'use client';

import { Fragment, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Combobox, type ComboboxDataAttributes } from '@/components/ui/combobox';

/**
 * ChoiceSelect (9d152a92) — ONE RULE FOR EVERY PERSONNEL DROPDOWN: fewer than SEARCH_MIN_CHOICES choices is a
 * plain native <select>, exactly as before; SEARCH_MIN_CHOICES or more opens with a search box (the shared
 * Combobox). The reporter approved the cut-off of 5 and asked for it to be one setting.
 *
 * THE COUNT is the options offered — `options` minus any row marked `uncounted` (a "None" row that clears the
 * field). The blank row (`blank`) and the legacy row (`legacy`) are never in `options`, so they never count.
 *
 * DECIDED ONCE PER MOUNT. The mode is a useState initializer, so a field never switches between a native
 * select and a search box while someone is filling it in. A list that remounts on a scope change (Movement's
 * lists are keyed by company) decides again for the new list.
 *
 * BELOW THE THRESHOLD IT IS THE NATIVE <select> IT REPLACES: the same element, attributes, value handling and
 * options in the same order (blank row, legacy row, options). Nothing visible or posted changes.
 *
 * AT OR ABOVE THE THRESHOLD the Combobox posts exactly what that native <select> would have posted:
 *  · the same `name` (and `form`), and none at all when the native select had no name (controlled forms that
 *    submit JSON or carry only changed fields through hidden inputs keep posting nothing from here);
 *  · a value that is not offered resolves as a native select resolves it — to the first enabled row — so an
 *    off-list stored value without a legacy row posts what the plain select would have posted;
 *  · `disabled` posts nothing; `required` blocks the submit through the Combobox's required proxy and
 *    focuses the field;
 *  · `onChange(value)` fires only when the value actually changes, as a native change event does.
 * Option order is never touched: a caller that sorted before still sorts, one that did not still does not.
 */
export const SEARCH_MIN_CHOICES = 5;

export type ChoiceSelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  /** A row that is offered but is not a choice — a "None" that clears the field. Shown, never counted. */
  uncounted?: boolean;
  /**
   * The heading of the group this row belongs to. Natively, each run of consecutive rows with the same group
   * is an <optgroup label={group}> (pass rows already in group order); in the search box the group is the
   * row's muted second line, and searchable. Counted like any row.
   */
  group?: string;
};

/** The number of real choices a list offers (the count the 5-choice rule reads). */
export function countChoices(options: readonly ChoiceSelectOption[]): number {
  return options.reduce((count, option) => (option.uncounted ? count : count + 1), 0);
}

/** Whether a list of this size gets the search box. */
export function choiceSearchable(options: readonly ChoiceSelectOption[]): boolean {
  return countChoices(options) >= SEARCH_MIN_CHOICES;
}

/**
 * The legacy row a call site shows for a stored value that is no longer offered, or null when the value is
 * empty or offered. `label` is the caller's own wording (for example "<value> (existing value)").
 */
export function legacyChoice(
  value: string | null | undefined,
  options: readonly ChoiceSelectOption[],
  label: (value: string) => string,
): ChoiceSelectOption | null {
  return value && !options.some((option) => option.value === value) ? { value, label: label(value) } : null;
}

export type ChoiceSelectProps = {
  options: readonly ChoiceSelectOption[];
  /** Label of the leading empty-value row ("None", "Select…"); omit or null for a list without one. */
  blank?: string | null;
  /** An extra row placed right after the blank row for a stored value no longer offered. Never counted. */
  legacy?: ChoiceSelectOption | null;
  /** Controlled value (a native select's `value`). */
  value?: string | null;
  /** Uncontrolled initial value (a native select's `defaultValue`). */
  defaultValue?: string | null;
  onChange?: (value: string) => void;
  name?: string;
  id?: string;
  form?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  /** Overrides the shared "Search…" placeholder of the search box. */
  searchPlaceholder?: string;
  /** Overrides the shared "No results found" line. */
  noResultsLabel?: string;
} & ComboboxDataAttributes;

export function ChoiceSelect(props: ChoiceSelectProps) {
  const [searchable] = useState(() => choiceSearchable(props.options));
  if (!searchable) return <NativeChoiceSelect {...props} />;
  return props.searchPlaceholder !== undefined && props.noResultsLabel !== undefined ? (
    <SearchableChoiceSelect {...props} searchPlaceholder={props.searchPlaceholder} noResultsLabel={props.noResultsLabel} />
  ) : (
    <SearchableChoiceSelectWithSharedCopy {...props} />
  );
}

function dataAttributesOf(props: ChoiceSelectProps): ComboboxDataAttributes {
  return Object.fromEntries(Object.entries(props).filter(([key]) => key.startsWith('data-'))) as ComboboxDataAttributes;
}

/** The native <select>, attribute for attribute and row for row as the call sites wrote it. */
function NativeChoiceSelect(props: ChoiceSelectProps) {
  const { options, blank, legacy, value, defaultValue, onChange, name, id, form, required, disabled, className } = props;
  const valueProps =
    value !== undefined ? { value: value ?? '' } : defaultValue !== undefined ? { defaultValue: defaultValue ?? '' } : {};
  return (
    <select
      {...dataAttributesOf(props)}
      id={id}
      name={name}
      form={form}
      required={required}
      disabled={disabled}
      aria-label={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      aria-describedby={props['aria-describedby']}
      aria-invalid={props['aria-invalid']}
      {...valueProps}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      className={className}
    >
      {blank != null && <option value="">{blank}</option>}
      {legacy && <option value={legacy.value}>{legacy.label}</option>}
      {groupRuns(options).map((run, index) =>
        run.group === undefined ? (
          <Fragment key={index}>{run.options.map(nativeOption)}</Fragment>
        ) : (
          <optgroup key={`${index}-${run.group}`} label={run.group}>
            {run.options.map(nativeOption)}
          </optgroup>
        ),
      )}
    </select>
  );
}

function nativeOption(option: ChoiceSelectOption) {
  return (
    <option key={option.value} value={option.value} disabled={option.disabled}>
      {option.label}
    </option>
  );
}

/** Consecutive rows sharing a group, in the order given. Rows with no group form runs of their own. */
function groupRuns(options: readonly ChoiceSelectOption[]) {
  const runs: { group: string | undefined; options: ChoiceSelectOption[] }[] = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    if (last && last.group === option.group) last.options.push(option);
    else runs.push({ group: option.group, options: [option] });
  }
  return runs;
}

function SearchableChoiceSelectWithSharedCopy(props: ChoiceSelectProps) {
  const t = useTranslations('common.choiceSelect');
  return <SearchableChoiceSelect {...props} searchPlaceholder={t('searchPlaceholder')} noResultsLabel={t('noResults')} />;
}

function SearchableChoiceSelect(props: ChoiceSelectProps & { searchPlaceholder: string; noResultsLabel: string }) {
  const { options, blank, legacy, value, defaultValue, onChange, name, id, form, required, disabled, className } = props;
  const controlled = value !== undefined;
  const [local, setLocal] = useState(defaultValue ?? '');
  // Memoized on the caller's arrays (9d152a92, import reviews with up to 1,280 fields on a page): a re-render with
  // the same options, legacy row and blank label rebuilds nothing and hands the Combobox the SAME options array,
  // so its own row list and selected label hold too. A caller that builds a new array each render still works;
  // it simply recomputes, as before.
  const rows = useMemo(
    () => [...(blank != null ? [{ value: '', label: blank }] : []), ...(legacy ? [legacy] : []), ...options],
    [options, legacy, blank],
  );
  const raw = controlled ? (value ?? '') : local;
  // A value no row offers resolves as a native <select> resolves it: to the first enabled row.
  const current = useMemo(
    () => (rows.some((row) => row.value === raw) ? raw : (rows.find((row) => !row.disabled)?.value ?? '')),
    [rows, raw],
  );
  const comboboxOptions = useMemo(
    () =>
      [...(legacy ? [legacy] : []), ...options].map(({ value: optionValue, label, disabled: optionDisabled, group }) => ({
        value: optionValue,
        label,
        disabled: optionDisabled,
        ...(group === undefined ? {} : { description: group }),
      })),
    [options, legacy],
  );
  return (
    <Combobox
      {...dataAttributesOf(props)}
      controlled
      name={name}
      id={id}
      form={form}
      required={required}
      disabled={disabled}
      className={className}
      ariaLabel={props['aria-label']}
      aria-labelledby={props['aria-labelledby']}
      aria-describedby={props['aria-describedby']}
      aria-invalid={props['aria-invalid']}
      value={current}
      clearable={blank != null}
      placeholder={blank ?? ''}
      options={comboboxOptions}
      searchPlaceholder={props.searchPlaceholder}
      noResultsLabel={props.noResultsLabel}
      // Never shown: `current` is always one of the rows above, so the Combobox never adds its own legacy row.
      legacySuffix=""
      onValueChange={(next) => {
        if (next === current) return;
        if (!controlled) setLocal(next);
        onChange?.(next);
      }}
    />
  );
}
