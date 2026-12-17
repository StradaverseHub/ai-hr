/**
 * The 5-choice rule's DATA HALF (9d152a92): the option shape, the threshold, the count and the legacy row.
 *
 * DELIBERATELY NOT A CLIENT MODULE. components/ui/choice-select.tsx is 'use client', so everything it exports
 * reaches a server component as a client reference: rendering <ChoiceSelect> from the server is the normal
 * island pattern, but CALLING a function exported from it throws at render
 * ("Attempted to call legacyChoice() from the server but legacyChoice is on the client"). These helpers are
 * pure and are called on both sides: components/profile-option-select.tsx builds the Personnel record's
 * Emergency-contact Relationship and Family Study-country lists on the SERVER, and staging (16 Dec 2026,
 * build 7prsG1FeP6OcbFegdRwRk) logged that error on every record load and replaced the page with
 * "This page could not be displayed" when HR opened "Add emergency contact". So they live here, with no
 * directive, and the client module only renders. test/server-client-boundary.test.ts follows the server
 * module graph so that a module a page renders cannot make this mistake again.
 */

/** The cut-off the reporter approved: fewer choices is a native <select>, this many or more gets a search box. */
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
