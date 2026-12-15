/**
 * 9d152a92 — drive a ChoiceSelect (components/ui/choice-select.tsx) the way a person does, whichever mode the
 * 5-choice rule gave it: a native <select> below SEARCH_MIN_CHOICES choices, the searchable Combobox at or
 * above it. A test written with these helpers keeps working when a fixture crosses the threshold, and a test
 * that must prove WHICH mode a field is in asserts that separately (isSearchableChoice).
 *
 * `target` is either a field name (the `name` the native select posted, or the Combobox's hidden input) or an
 * element: the native <select>, the Combobox trigger, or any element inside the Combobox root. Pass `scope` to
 * look up a name inside one container. Everything is synchronous (fireEvent, wrapped in act by Testing Library).
 */
import { fireEvent } from '@testing-library/react';

const COMBOBOX_ROOT = '[data-enter-owner="combobox"]';
const TRIGGER = 'button[aria-haspopup="listbox"]';

type Target = string | Element;

/** The native <select> or the Combobox root the target names. Throws when there is none. */
function resolve(target: Target, scope: ParentNode): HTMLSelectElement | HTMLElement {
  let element: Element | null;
  if (typeof target === 'string') {
    const name = target.replace(/["\\]/g, '\\$&');
    element = scope.querySelector(`select[name="${name}"], input[type="hidden"][name="${name}"]`);
    if (!element) throw new Error(`No choice field named "${target}"`);
  } else element = target;
  if (element instanceof HTMLSelectElement) return element;
  const root = element.closest(COMBOBOX_ROOT) ?? element.querySelector(COMBOBOX_ROOT);
  if (root instanceof HTMLElement) return root;
  const select = element.querySelector('select');
  if (select) return select;
  throw new Error('The target is neither a native select nor a searchable choice field');
}

/** True when the field renders the searchable Combobox (5 or more choices), false for a native select. */
export function isSearchableChoice(target: Target, scope: ParentNode = document): boolean {
  return !(resolve(target, scope) instanceof HTMLSelectElement);
}

/** The control a person focuses: the native <select>, or the Combobox's trigger button. */
export function choiceControl(target: Target, scope: ParentNode = document): HTMLSelectElement | HTMLButtonElement {
  const field = resolve(target, scope);
  if (field instanceof HTMLSelectElement) return field;
  return field.querySelector(TRIGGER) as HTMLButtonElement;
}

/** The value the field currently holds (what a native select reports, or the Combobox's hidden value). */
export function choiceValue(target: Target, scope: ParentNode = document): string {
  const field = resolve(target, scope);
  if (field instanceof HTMLSelectElement) return field.value;
  const hidden = Array.from(field.children).find((child): child is HTMLInputElement => child instanceof HTMLInputElement && child.type === 'hidden');
  if (hidden) return hidden.value;
  // An unnamed (controlled, posts-nothing) Combobox: the trigger shows the chosen row's label only.
  throw new Error('This searchable field has no name; read its value from the owning state instead');
}

function openList(root: HTMLElement): HTMLElement {
  const trigger = root.querySelector(TRIGGER) as HTMLButtonElement;
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  const list = root.querySelector<HTMLElement>('[role="listbox"]');
  if (!list) throw new Error('The searchable field did not open');
  return list;
}

const matches = (text: string, label: string | RegExp) => (typeof label === 'string' ? text === label : label.test(text));

/** Every row the field offers, in order (blank and legacy rows included), by visible label. */
export function choiceLabels(target: Target, scope: ParentNode = document): string[] {
  const field = resolve(target, scope);
  if (field instanceof HTMLSelectElement) return Array.from(field.options).map((option) => option.textContent ?? '');
  const list = openList(field);
  const labels = Array.from(list.querySelectorAll('[role="option"]')).map((option) => option.textContent ?? '');
  fireEvent.keyDown(field.querySelector('input[role="combobox"]') ?? field.querySelector(TRIGGER)!, { key: 'Escape' });
  return labels;
}

/**
 * Pick the row whose visible label is `label` (exact text, or a RegExp), as a person does: change the
 * native select, or open the Combobox and press the row.
 */
export function pickOption(target: Target, label: string | RegExp, scope: ParentNode = document): void {
  const field = resolve(target, scope);
  if (field instanceof HTMLSelectElement) {
    const option = Array.from(field.options).find((candidate) => matches(candidate.textContent ?? '', label));
    if (!option) throw new Error(`No option "${String(label)}" in select ${field.name || field.id}`);
    fireEvent.change(field, { target: { value: option.value } });
    return;
  }
  const list = openList(field);
  const row = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).find((candidate) => matches(candidate.textContent ?? '', label));
  if (!row) throw new Error(`No option "${String(label)}" in the searchable field`);
  fireEvent.mouseDown(row);
}
