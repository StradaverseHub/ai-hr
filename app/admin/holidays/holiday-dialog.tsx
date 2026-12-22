'use client';

import { ActionButton } from '@/components/ui/action-button';
import { startTransition, useActionState, useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { ErrorBanner, Field, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { saveHolidayAction, type HolidaySaveResult } from '../actions';

/**
 * Holidays — Add / Edit a holiday, in a MODAL DIALOG over the list (def44f29).
 *
 * WHY THIS FILE EXISTS. "Add holiday" was an anchor jump to a form card BELOW the paged list, and every
 * row was an inline edit form; National / State was read-only text with no way to set it, so every
 * holiday added from the screen was national and moving one to a state meant delete-and-recreate. The
 * reporter asked for the form in a window over the list and for National / State to be changeable.
 *
 * THE SHAPE IS app/admin/settings/movement/movement-type-dialog.tsx (1b87e8a0), copied on purpose rather
 * than re-derived: Radix Dialog, useActionState over a VALUE-RETURNING server action, CONTROLLED inputs,
 * every label pre-translated by the server page, no t() and no core/ import in the island. Read that
 * file's header for why each of those is load-bearing; the short version is that a refused save must
 * keep the dialog open with the typing intact, and React 19 resets a `<form action={…}>` once the action
 * settles — success or failure — snapping every <select> and checkbox back to its default while React
 * still holds what was chosen.
 *
 * ⚠️ THE RESET IS NOT CANCELLED HERE, IT IS NEVER REQUESTED. The movement dialog cancels it with
 * `onReset={(e) => e.preventDefault()}`. That handler cannot run: react-dom 19.2 switches its own event
 * listener OFF for the commit phase (`_enabled = false`) and calls `form.reset()` INSIDE that phase, so
 * the `reset` event it fires is dropped by React before any onReset sees it — proved by rendering in
 * test/holiday-dialog.dom.test.tsx, where a controlled state <select> came back "National" after a
 * refused save with the cancel in place. React only requests the reset for a submission that goes
 * through the form's `action` prop, so this form has no `action`: onSubmit builds the FormData and
 * dispatches the same useActionState action inside startTransition. Same pending state, same result,
 * no reset. (The onReset cancel is kept as well: it costs nothing and covers a manual form.reset().)
 *
 * WHAT DIFFERS FROM THE MOVEMENT DIALOG, and why:
 *   · ON SUCCESS THE ACTION RETURNS A PATH and the island `router.push`es it. The Holiday master pages
 *     and is ordered by date, so the row you just saved can be on another page than the one you were
 *     on; the redirect used to carry holidayFollowPath (9da61c86) and this keeps that behaviour without
 *     a redirect. The hidden filter fields ride inside this form so the action can rebuild the address.
 *   · NATIONAL / STATE is a dropdown fed per country by the server page from the country pack's state
 *     list (never a hand-typed second copy). A business-group / holiday-group row gets a FIXED label and
 *     no picker at all — and then posts no `state` field, which is how the action knows to leave it
 *     alone (the service refuses a change on such a row independently).
 *   · COUNTRY is a dropdown when adding and read-only when editing: updateHoliday takes no country.
 *
 * Mounted only while open, so every open starts from the server's values — a cancelled edit cannot leak
 * into the next one, and the Add dialog always opens on today's date.
 *
 * 2f9fa1de (stage 1) — THE SETUP THE OWNER APPROVED:
 *   · NATIONAL / STATE IS A SEARCHABLE MULTI-SELECT (components/ui/multi-select-popover.tsx): nothing picked is
 *     National, otherwise one or more states. It posts `statesPosted` plus one `states` per state, so the action can
 *     tell "National" (marker, no states) from "not on the form" (no marker: leave the scope alone). The service
 *     writes one row per state tied by a set id, and edits or removes the whole set. Offered only for a country whose
 *     pack lists states; any other country is National.
 *   · COUNTRY shows its name in the reader's language, e.g. "Malaysia (MY)" (the page builds the labels with
 *     Intl.DisplayNames).
 *   · HOLIDAY TYPE offers Public Holiday and Company Holiday. An existing Optional row shows "Optional (no longer
 *     offered)" and keeps it; nothing new becomes Optional. A Company Holiday never applies to everyone: on Add it
 *     asks which Holiday Group it belongs to ("Applies to", `scopeOwner` = `group:<id>`), on Edit an unscoped row
 *     cannot become one (the service refuses, and the dialog says how). Companies are NOT offered here: a
 *     company-scoped holiday row REPLACES that company's whole calendar for the year (core/holidays.ts Step 1,
 *     ADR-0055 single-winner), so one "Family Day" would wipe every public holiday of the company's staff. A
 *     Holiday Group's own day is added on top of its calendar instead. Existing company rows keep their fixed label.
 *   · "GAZETTED PUBLIC HOLIDAY" replaces the Tentative box and is its inverse (gazetted = !tentative; the stored
 *     column is unchanged). Public Holidays only; ticked by default on Add (owner decision). It posts
 *     `gazettedPosted` so an unticked box is told apart from a box that was not shown.
 *
 * 66b9acc6 (stage 3) — NATIONAL IS EVERY STATE TICKED, AND NOTHING TICKED IS NOT A CHOICE:
 *   · The picker's bulk control reads "Select all (National)" and ticks every state of the pack (not only the rows a
 *     search shows). With every state ticked the trigger and a badge say "National holiday", and the form posts
 *     `statesNational` and NO `states`: one National row, not one row per state.
 *   · Some states ticked posts those states, as before. NOTHING ticked shows a note and is refused by the action and
 *     the service ("Choose at least one state, or Select all for a National holiday.").
 *   · An existing National holiday opens with every state ticked. Add opens with nothing ticked, so National is a
 *     deliberate choice rather than the default an untouched picker used to mean.
 *   · A country whose pack lists no states stays National only (read-only), and posts `statesNational`.
 */

/** Every visible string, resolved by the server page. Add and Edit pass different title/hint. */
export type HolidayDialogLabels = {
  title: string;
  hint: string;
  name: string;
  namePlaceholder: string;
  date: string;
  nationalState: string;
  /** Under the picker: what National means and what choosing states does. */
  nationalStateHint: string;
  /** National, for a country with no states (read-only field). */
  national: string;
  /** 66b9acc6 — the picker's text when nothing is chosen (not a valid choice). */
  statesNone: string;
  /** 66b9acc6 — the trigger text and badge when every state is ticked. */
  nationalHoliday: string;
  /** 66b9acc6 — the note under the picker when nothing is ticked. */
  statesRequired: string;
  statesSearch: string;
  /** 66b9acc6 — "Select all (National)". */
  statesSelectAll: string;
  statesClear: string;
  /** "{count} states" with the placeholder left in; filled here. */
  statesSelectedTemplate: string;
  /** "No state matches “{query}”." with the placeholder left in; filled here. */
  statesNoMatchTemplate: string;
  /** Under the fixed label of a business-group / holiday-group row. */
  scopeFixedHint: string;
  holidayType: string;
  country: string;
  active: string;
  gazetted: string;
  gazettedHint: string;
  appliesTo: string;
  appliesToPlaceholder: string;
  appliesToHint: string;
  /** Shown when an unscoped row is switched to Company Holiday on Edit. */
  companyTypeNeedsScope: string;
  /** 66b9acc6 (stage 2) — "Add to Holiday Groups for {year}" with the placeholder left in; filled here. */
  addToGroupsTemplate?: string;
  /** Under that list: what ticking a group does. */
  addToGroupsHint?: string;
  submit: string;
  saving: string;
  cancel: string;
  close: string;
};

/** The active list filter, echoed as hidden fields so the action can land the admin back in the same
 *  view (app/admin/actions.ts holidaysPath reads exactly these four). `size` is '' unless the READER
 *  chose a rows-per-page — posting the resolved default would write ?size=25 into a bare address. */
export type HolidayDialogFilter = { country: string; year: string; page: string; size: string };

export type HolidayDialogInitial = {
  name: string;
  holidayDate: string;
  /** [] = National; otherwise state labels from the country's pack (one holiday, one row per state). */
  states: string[];
  holidayType: string;
  country: string;
  active: boolean;
  /** The stored flag; the dialog shows its inverse as "Gazetted Public Holiday". */
  tentative: boolean;
};

export type HolidayDialogOption = { value: string; label: string };

/** 66b9acc6 (stage 2) — a Holiday Group that has set a year up: the states it ticks there and whether it ticks a
 *  National holiday. Keyed by `${country}|${year}` in `yearGroups`. */
export type HolidayDialogYearGroup = { id: string; name: string; states: readonly string[]; national: boolean };

type FormProps = {
  /** null = adding; an id = editing that holiday (any row of its set). */
  id: string | null;
  initial: HolidayDialogInitial;
  /** A business-group / holiday-group row's scope label, shown read-only in place of the picker; null for
   *  a national or state row. */
  fixedScope: string | null;
  /** ISO code and its name in the reader's language, e.g. { value: 'MY', label: 'Malaysia (MY)' }. */
  countryOptions: readonly HolidayDialogOption[];
  /** Per ISO country code, the pack's state labels. A country with no pack lists none: National only. */
  statesByCountry: Record<string, readonly string[]>;
  typeOptions: readonly HolidayDialogOption[];
  /** What a Company Holiday may belong to on Add: the Holiday Groups, as `group:<id>` values. */
  scopeOwners: readonly HolidayDialogOption[];
  /** 66b9acc6 (stage 2) — on Add: per `${country}|${year}`, the groups with ticks in that year (absent on Edit). */
  yearGroups?: Readonly<Record<string, readonly HolidayDialogYearGroup[]>>;
  filter: HolidayDialogFilter;
  labels: HolidayDialogLabels;
};

export function HolidayDialog({
  triggerLabel,
  triggerClassName,
  ...form
}: FormProps & { triggerLabel: string; triggerClassName: string }) {
  const [open, setOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        {/* `cursor-pointer` is not decoration: Tailwind v4's preflight gives a <button> the ARROW cursor,
            and the Add trigger replaced an <a>. Without it the button stops looking clickable. */}
        <button type="button" className={`cursor-pointer ${triggerClassName}`}>
          {triggerLabel}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          // Radix would focus the ✕ first; the name is what you came to type (and on Edit, to correct).
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            nameRef.current?.focus();
            nameRef.current?.select();
          }}
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-4rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
        >
          <HolidayForm {...form} nameRef={nameRef} onSaved={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HolidayForm({
  id,
  initial,
  fixedScope,
  countryOptions,
  statesByCountry,
  typeOptions,
  scopeOwners,
  yearGroups,
  filter,
  labels,
  nameRef,
  onSaved,
}: FormProps & {
  nameRef: RefObject<HTMLInputElement | null>;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<HolidaySaveResult | null, FormData>(
    saveHolidayAction,
    null,
  );
  const [name, setName] = useState(initial.name);
  const [holidayDate, setHolidayDate] = useState(initial.holidayDate);
  // 66b9acc6 — an existing National holiday (an Edit with no states) opens with every state ticked; Add opens with
  // nothing ticked. A fixed-scope row never shows the picker, so its states are never read.
  const [holidayStates, setHolidayStates] = useState<string[]>(() =>
    id && initial.states.length === 0 ? [...(statesByCountry[initial.country] ?? [])] : initial.states,
  );
  const [holidayType, setHolidayType] = useState(initial.holidayType);
  const [country, setCountry] = useState(initial.country);
  const [active, setActive] = useState(initial.active);
  const [gazetted, setGazetted] = useState(!initial.tentative);
  const [scopeOwner, setScopeOwner] = useState('');

  const stateOptions = statesByCountry[country] ?? [];
  // 66b9acc6 — National is every state of the country ticked (or a country with no states at all).
  const isNational = stateOptions.length === 0 || stateOptions.every((s) => holidayStates.includes(s));
  const noneChosen = stateOptions.length > 0 && holidayStates.length === 0;
  const countryLabel = countryOptions.find((o) => o.value === country)?.label ?? country;
  const isCompany = holidayType === 'company';
  const isPublic = holidayType === 'public';
  // A Company Holiday on Add asks what it belongs to; an existing row's scope is fixed (fixedScope), and an unscoped
  // row cannot become one here (the service refuses; the hint says how).
  const asksOwner = isCompany && !id && !fixedScope;
  const companyNeedsScope = isCompany && !!id && !fixedScope;

  // 66b9acc6 (stage 2) — A GROUP YEAR IS ITS TICKS. A new National or state holiday reaches a Holiday Group's staff in
  // a year the group has set up only if the group ticks it, so Add lists those groups (the ones with ticks in the
  // holiday's year and country) and pre-ticks them: every group for a National holiday, the groups already ticking one
  // of its states for a state holiday. The admin can change any box; the choice is kept per group while the dialog is
  // open. Posted as `addToGroups`; createHoliday writes the ticks in the same transaction.
  const holidayYear = /^\d{4}/.test(holidayDate) ? holidayDate.slice(0, 4) : '';
  const offeredGroups = !id && !fixedScope && !isCompany ? (yearGroups?.[`${country}|${holidayYear}`] ?? []) : [];
  const [groupChoice, setGroupChoice] = useState<Record<string, boolean>>({});
  const preTicked = (g: HolidayDialogYearGroup) => isNational || g.states.some((st) => holidayStates.includes(st));
  const groupTicked = (g: HolidayDialogYearGroup) => groupChoice[g.id] ?? preTicked(g);

  // The close goes through a ref so the effect fires once per RESULT (each submit returns a fresh object)
  // rather than every time the parent hands down a new arrow. The action has already revalidated the
  // route; pushing the returned path is what puts the saved row's page in front of the admin, and the
  // refresh redraws the list under the dialog when that path is the one already on screen.
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  });
  useEffect(() => {
    if (state?.ok) {
      router.push(state.path);
      router.refresh();
      onSavedRef.current();
    }
  }, [state, router]);

  return (
    <form
      // NO `action` PROP, ON PURPOSE — see the file header. Dispatching the action ourselves is what
      // keeps React from resetting the form when it settles; a refused save must show "Sabah" over a
      // form that will save "Sabah", not "National".
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => formAction(formData));
      }}
      onReset={(e) => e.preventDefault()}
      className="flex flex-col gap-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <Dialog.Title className="text-base font-semibold">{labels.title}</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted-foreground">
            {labels.hint}
          </Dialog.Description>
        </div>
        <Dialog.Close asChild>
          <button
            type="button"
            aria-label={labels.close}
            className="rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            ✕
          </button>
        </Dialog.Close>
      </div>

      {/* The service's refusal, in the dialog rather than as a redirect — see the file header. */}
      <div aria-live="polite">{state && !state.ok && <ErrorBanner message={state.error} />}</div>

      {/* The row being edited. Absent when adding, which is what makes the action an insert. */}
      {id && <input type="hidden" name="id" value={id} />}
      {/* The list filter, so the action can rebuild the address of the view the admin was in. */}
      <input type="hidden" name="filterCountry" value={filter.country} />
      <input type="hidden" name="filterYear" value={filter.year} />
      <input type="hidden" name="filterPage" value={filter.page} />
      {filter.size && <input type="hidden" name="filterSize" value={filter.size} />}

      <Field label={labels.name}>
        <input
          ref={nameRef}
          name="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputCls}
          placeholder={labels.namePlaceholder}
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={labels.date}>
          <input
            name="holidayDate"
            type="date"
            required
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
            className={`${inputCls} font-mono tabular-nums`}
          />
        </Field>
        <Field label={labels.country}>
          {/* Fixed on edit: updateHoliday takes no country, and the leave/attendance counters match a
              holiday on company.country — re-homing a row is a delete and an add. */}
          {id ? (
            <input className={inputCls} value={countryLabel} readOnly disabled />
          ) : (
            <select
              name="country"
              value={country}
              onChange={(e) => {
                const next = e.target.value;
                setCountry(next);
                // A state belongs to one country: switching country drops the states the new one lacks. National
                // (every state ticked) stays National: every state of the new country is ticked.
                const nextOptions = statesByCountry[next] ?? [];
                setHolidayStates((chosen) =>
                  isNational ? [...nextOptions] : chosen.filter((s) => nextOptions.includes(s)),
                );
              }}
              className={inputCls}
            >
              {countryOptions.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <Field label={labels.holidayType}>
        <select
          name="holidayType"
          value={holidayType}
          onChange={(e) => setHolidayType(e.target.value)}
          className={inputCls}
        >
          {typeOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>

      {/* National / State, or what a Company Holiday belongs to. A business-group / holiday-group row shows its
          fixed label and posts NO scope field — the action reads the marker's presence, the service refuses a
          change anyway. */}
      {fixedScope ? (
        <div className="flex flex-col gap-1.5">
          <Field label={labels.nationalState}>
            <input className={inputCls} value={fixedScope} readOnly disabled />
          </Field>
          <p className="text-xs text-muted-foreground">{labels.scopeFixedHint}</p>
        </div>
      ) : asksOwner ? (
        <div className="flex flex-col gap-1.5">
          <Field label={labels.appliesTo}>
            <select
              name="scopeOwner"
              required
              value={scopeOwner}
              onChange={(e) => setScopeOwner(e.target.value)}
              className={inputCls}
            >
              <option value="">{labels.appliesToPlaceholder}</option>
              {scopeOwners.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-xs text-muted-foreground">{labels.appliesToHint}</p>
        </div>
      ) : companyNeedsScope ? (
        <p role="note" className="text-xs text-amber-700 dark:text-amber-400">{labels.companyTypeNeedsScope}</p>
      ) : (
        <div className="flex flex-col gap-1.5" data-testid="holiday-states">
          {/* The marker says the picker was on the form. 66b9acc6: National posts `statesNational` and no `states`;
              the marker with neither is an empty choice, which the action refuses. */}
          <input type="hidden" name="statesPosted" value="1" />
          {isNational && <input type="hidden" name="statesNational" value="1" />}
          {stateOptions.length > 0 ? (
            <>
              <MultiSelectPopover
                label={labels.nationalState}
                allLabel={labels.statesNone}
                options={stateOptions.map((s) => ({ id: s, name: s }))}
                selected={new Set(holidayStates)}
                // Kept in the pack's order, whatever order they were ticked in.
                onChange={(next) => setHolidayStates(stateOptions.filter((s) => next.has(s)))}
                // Every state ticked is National: no `states` are posted, `statesNational` is.
                name={isNational ? undefined : 'states'}
                searchPlaceholder={labels.statesSearch}
                selectAllLabel={labels.statesSelectAll}
                selectAllScope="all"
                clearAllLabel={labels.statesClear}
                selectedCount={(n) =>
                  n === stateOptions.length
                    ? labels.nationalHoliday
                    : n === 1
                      ? holidayStates[0] ?? ''
                      : labels.statesSelectedTemplate.replace('{count}', String(n))
                }
                emptyLabelFor={(q) => labels.statesNoMatchTemplate.replace('{query}', q)}
              />
              {isNational && (
                <span
                  data-testid="holiday-national-badge"
                  className="w-fit rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400"
                >
                  {labels.nationalHoliday}
                </span>
              )}
              {noneChosen && (
                <p role="note" className="text-xs text-amber-700 dark:text-amber-400">
                  {labels.statesRequired}
                </p>
              )}
            </>
          ) : (
            <Field label={labels.nationalState}>
              <input className={inputCls} value={labels.national} readOnly disabled />
            </Field>
          )}
          <p className="text-xs text-muted-foreground">{labels.nationalStateHint}</p>
        </div>
      )}

      {offeredGroups.length > 0 && (
        <fieldset className="flex flex-col gap-1.5" data-testid="holiday-add-to-groups">
          <legend className="mb-1 text-sm font-medium">
            {(labels.addToGroupsTemplate ?? '').replace('{year}', holidayYear)}
          </legend>
          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2">
            {offeredGroups.map((g) => (
              <label key={g.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="addToGroups"
                  value={g.id}
                  checked={groupTicked(g)}
                  onChange={(e) => setGroupChoice((prev) => ({ ...prev, [g.id]: e.target.checked }))}
                  className="size-4"
                />
                {g.name}
              </label>
            ))}
          </div>
          {labels.addToGroupsHint && <p className="text-xs text-muted-foreground">{labels.addToGroupsHint}</p>}
        </fieldset>
      )}

      <div className="flex flex-col gap-3">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            name="active"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="size-4"
          />
          {labels.active}
        </label>
        {/* 2f9fa1de — the stored `tentative` flag, inverted (ADR-0063: a not-yet-gazetted date still counts). */}
        {isPublic && (
          <div className="flex flex-col gap-1">
            <input type="hidden" name="gazettedPosted" value="1" />
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                name="gazetted"
                checked={gazetted}
                onChange={(e) => setGazetted(e.target.checked)}
                className="size-4"
              />
              {labels.gazetted}
            </label>
            <p className="pl-6 text-xs text-muted-foreground">{labels.gazettedHint}</p>
          </div>
        )}
      </div>

      <div className="mt-1 flex items-center justify-end gap-2">
        <Dialog.Close asChild>
          <button type="button" className={btnGhost}>
            {labels.cancel}
          </button>
        </Dialog.Close>
        <ActionButton aria-busy={pending} type="submit" className={btnPrimary} disabled={pending}>
          {pending ? labels.saving : labels.submit}
        </ActionButton>
      </div>
    </form>
  );
}
