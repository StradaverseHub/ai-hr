'use client';

import { useEffect } from 'react';

/**
 * Board 40066191 — clicking ANYWHERE in a date box opens its calendar, on every screen of the web app.
 *
 * A native `<input type="date">` (and month, datetime-local, week) opens the browser's calendar only from its
 * small calendar icon; a click on the text just puts the caret in the day, month or year part. The ~40 boxes
 * built on components/ui/date-field.tsx (r422, board 7e784380) already open the calendar on any click. This
 * gives the other ~270 raw native boxes the same behaviour ONCE, for the whole app, instead of screen by screen:
 * one bubbling `click` listener on the document, mounted in app/providers.tsx, which every shell renders.
 *
 * WHAT IT DOES NOT CHANGE. It never reads or writes an input's name, value, min, max, required or format, and it
 * touches no server action or validation: the box posts exactly what it posted before. It calls the browser's
 * own `showPicker()`, the same call DateField makes, so the calendar is the browser's own as today.
 *
 * WHEN IT STAYS OUT OF THE WAY (today's behaviour is kept):
 *  - KEYBOARD: no focus or keydown handler, so Tab into a box does not pop the calendar and typing digits works.
 *    After a CLICK the open calendar takes the keys: Esc closes it, and then the digits reach the box (14e8981d r2).
 *  - disabled (including inside `<fieldset disabled>`, via `:disabled`) and readOnly boxes stay closed;
 *  - a DateField (`[data-date-field]`) already opens its own picker, so it is not asked twice;
 *  - any box inside `[data-native-picker="off"]` (an opt-out for a special case);
 *  - a click a handler has already claimed (`defaultPrevented`);
 *  - time-only boxes (`type="time"`) are not dates and are left alone.
 * `showPicker()` throws without a user gesture, in a cross-origin frame, or where unsupported; the catch keeps
 * the native behaviour (the caret lands in the box), exactly as DateField does. Browsers without `showPicker`
 * skip the call.
 */
const PICKER_TYPES = new Set(['date', 'month', 'datetime-local', 'week']);

type PickerInput = HTMLInputElement & { showPicker?: () => void };

/** The click's date-like input, if the calendar should open for it; otherwise null. Exported for the test. */
export function pickerInputFor(event: MouseEvent): PickerInput | null {
  if (event.defaultPrevented) return null;
  const el = event.target;
  if (!(el instanceof HTMLInputElement)) return null;
  if (!PICKER_TYPES.has(el.type)) return null;
  if (el.disabled || el.readOnly || el.matches(':disabled')) return null;
  if (el.closest('[data-date-field]') || el.closest('[data-native-picker="off"]')) return null;
  return el;
}

export function DatePickerOnClick() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const el = pickerInputFor(event);
      if (!el) return;
      try {
        el.showPicker?.();
      } catch {
        // No user gesture, a cross-origin frame, or the picker is already showing: keep the native behaviour.
      }
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  return null;
}
