'use client';

import { useEffect, useRef, useState } from 'react';
import { ChoiceSelect, type ChoiceSelectProps } from '@/components/ui/choice-select';
import { choiceSearchable } from '@/components/ui/choice-options';

/**
 * 9d152a92 — a ChoiceSelect that a DOM-id island can still read and write.
 *
 * WHY THIS EXISTS. The "Same as Permanent Address" island (components/same-as-permanent-address.tsx) copies
 * the Permanent State and Country into the Correspondence pair by DOM id, with `.value =`, and mirrors later
 * Permanent edits by listening for `input`/`change`. That works on a native <select>. Under the 5-choice rule
 * a State or Country catalog of 5 or more choices is the searchable Combobox, which holds its choice in React
 * state and fires no DOM change event, so the plain copy would silently do nothing — a regression the plan
 * forbids ("all existing … functions must continue working exactly as before").
 *
 * BELOW THE THRESHOLD this renders the plain ChoiceSelect, i.e. the native <select>, untouched: the island's
 * `.value =` writes and DOM events reach it exactly as before.
 *
 * AT OR ABOVE IT, the value lives here and a root element marked `data-coordinated-choice` speaks a tiny DOM
 * protocol the island uses instead:
 *   · `CHOICE_SET_EVENT` (detail = value) sets the field from outside. It is a programmatic write, so — like a
 *     native `.value =` — it announces nothing;
 *   · `CHOICE_CHANGE_EVENT` (detail = value) is dispatched when the PERSON picks a row, as a native select
 *     fires `change`. The detail carries the new value because the hidden input is only rewritten on the
 *     render that follows.
 * The field still posts through the ChoiceSelect's own hidden input under the same `name`.
 *
 * The mode is decided once per mount from the same options the inner ChoiceSelect decides from, so the two
 * always agree.
 */
export const CHOICE_SET_EVENT = 'aihr:choice-set';
export const CHOICE_CHANGE_EVENT = 'aihr:choice-change';
const ROOT_ATTR = 'data-coordinated-choice';
const ROOT_SELECTOR = `[${ROOT_ATTR}]`;

export function CoordinatedChoiceSelect(props: ChoiceSelectProps) {
  const [searchable] = useState(() => choiceSearchable(props.options));
  return searchable ? <SearchableCoordinatedChoice {...props} /> : <ChoiceSelect {...props} />;
}

function SearchableCoordinatedChoice(props: ChoiceSelectProps) {
  const { onChange } = props;
  const [value, setValue] = useState(props.defaultValue ?? props.value ?? '');
  const rootRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const set = (event: Event) => setValue(String((event as CustomEvent<unknown>).detail ?? ''));
    root.addEventListener(CHOICE_SET_EVENT, set);
    return () => root.removeEventListener(CHOICE_SET_EVENT, set);
  }, []);
  return (
    <span ref={rootRef} className="contents" {...{ [ROOT_ATTR]: '' }}>
      <ChoiceSelect
        {...props}
        defaultValue={undefined}
        value={value}
        onChange={(next) => {
          setValue(next);
          rootRef.current?.dispatchEvent(new CustomEvent(CHOICE_CHANGE_EVENT, { detail: next }));
          onChange?.(next);
        }}
      />
    </span>
  );
}

/** The coordinated root an element (a trigger found by DOM id) belongs to, or null for a native control. */
export function coordinatedChoiceRoot(element: Element | null): HTMLElement | null {
  return (element?.closest(ROOT_SELECTOR) as HTMLElement | null) ?? null;
}

/** The value a field found by DOM id holds right now: the native control's `.value`, or the searchable
 *  field's posted (hidden) value. */
export function coordinatedChoiceValue(element: HTMLElement): string {
  const root = coordinatedChoiceRoot(element);
  if (!root) return (element as HTMLInputElement | HTMLSelectElement).value;
  const hidden = root.querySelector<HTMLInputElement>('input[type="hidden"]');
  return hidden?.value ?? '';
}

/** Writes a value into a field found by DOM id, programmatically (no change is announced). */
export function setCoordinatedChoice(element: HTMLElement, value: string): void {
  const root = coordinatedChoiceRoot(element);
  if (root) root.dispatchEvent(new CustomEvent(CHOICE_SET_EVENT, { detail: value }));
  else (element as HTMLInputElement | HTMLSelectElement).value = value;
}
