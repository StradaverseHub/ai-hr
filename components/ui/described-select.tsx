'use client';

import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';
import { RequiredMark } from '@/components/ui/section-card';
import { ENTER_OWNER_ATTR } from '@/lib/tab-save-dom';
import { cn } from '@/lib/utils';

/**
 * DescribedSelect (board 2e1666ba, plan revision 4) — ONE dropdown whose every option carries its own description,
 * shown inside the list under the option's name and never cut off, plus the chosen option's description under the
 * closed field. It replaces the grey "what each option means" boxes the Leave Cycle and Earning Method fields had
 * beside a native <select>, which cannot show text per option.
 *
 * WHAT IT IS, AS A FORM CONTROL. A select-only combobox (WAI-ARIA APG pattern): a button with role="combobox" that
 * keeps focus while a role="listbox" opens under it, the highlighted option named by aria-activedescendant. It posts
 * what a native <select name> would post: a hidden <input name value> carrying the chosen value, inside the form that
 * holds it. `required` is enforced by a visually hidden proxy input (a hidden input never takes part in constraint
 * validation), which hands the browser's focus to the trigger, as components/ui/combobox.tsx does.
 *
 * DISABLED OPTIONS are listed greyed out and can never be chosen. One with a `disabledReason` shows it in place of its
 * description (2bea4d8e), and the keyboard and the pointer reach it, so a screen reader reads the reason too; Enter, Space
 * and a click still do nothing on it. One without a reason is passed over. A disabled option may still be the current
 * value (a setting saved before the rule that greys it), and then it shows as chosen, as a native <select> shows a
 * selected disabled option.
 *
 * NOT WRAPPED IN A <label>. A click inside a <label> is forwarded to its first labelable descendant, so a label round
 * the list would re-click the trigger after every pick. The field draws its own caption and names the trigger with
 * aria-labelledby instead.
 *
 * IT OWNS THE ENTER KEY while focused (ENTER_OWNER_ATTR, lib/tab-save-dom.ts): Enter opens the list or picks the
 * highlighted option, and never asks a surrounding tab to save.
 *
 * GROUPS (c507f512 revision 5). Options that carry the same `group` and stand next to each other sit under one heading,
 * as an <optgroup> does: the heading names the group and is never an option. Options without one are drawn as before.
 *
 * Controlled: the caller holds the value and gets every pick through `onValueChange`. Pure presentation.
 */
export type DescribedSelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Why a disabled option cannot be chosen, in one line. */
  disabledReason?: string;
  /** The heading this option stands under. Options of one group are given next to each other. */
  group?: string | null;
};

/** The options as they stand, cut where the group changes; `group` is null for a run without a heading. */
function runsOf(options: DescribedSelectOption[]): { group: string | null; indexes: number[] }[] {
  const runs: { group: string | null; indexes: number[] }[] = [];
  options.forEach((o, i) => {
    const group = o.group ?? null;
    const last = runs.at(-1);
    if (last && last.group === group) last.indexes.push(i);
    else runs.push({ group, indexes: [i] });
  });
  return runs;
}

export function DescribedSelect({
  label,
  name,
  value,
  options,
  onValueChange,
  placeholder,
  required = false,
  requiredMark = false,
  testId,
  className,
  showChosenDescription = true,
}: {
  /** The field's caption; it also names the combobox. */
  label: string;
  /** The posted field name. Omit it and nothing is posted (the caller posts the value its own way). */
  name?: string;
  value: string;
  options: DescribedSelectOption[];
  onValueChange: (value: string) => void;
  /** Shown on the closed field while `value` matches no option (for example a blank required choice). */
  placeholder?: string;
  required?: boolean;
  /** The red asterisk of a required field after the caption. Off by default. */
  requiredMark?: boolean;
  testId?: string;
  className?: string;
  /** The chosen option's description under the closed field. On by default. */
  showChosenDescription?: boolean;
}) {
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const listId = `${baseId}-list`;
  const helpId = `${baseId}-help`;
  const optionId = (index: number) => `${baseId}-option-${index}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const optionRefs = useRef<(HTMLLIElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const [activeIdx, setActiveIdx] = useState(Math.max(0, selectedIndex));

  // Opened near the bottom of the window or inside a clipping box, the list opens upwards or shrinks to fit.
  useFitToView(open, listRef, options.length);

  // Close on a press outside the field.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Escape closes the open list and nothing else. A dialog round the field listens on the document before the field's own
  // handler runs, and leaves an Escape alone that was already answered.
  useEffect(() => {
    if (!open) return;
    const answered = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', answered, true);
    return () => window.removeEventListener('keydown', answered, true);
  }, [open]);

  // Keep the highlighted option in view as it moves.
  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx, open]);

  const passedOver = (o: DescribedSelectOption) => o.disabled === true && !o.disabledReason;
  const nextFrom = (from: number, step: 1 | -1): number => {
    for (let i = from; i >= 0 && i < options.length; i += step) if (!passedOver(options[i]!)) return i;
    return -1;
  };
  // A pointer that moves highlights the row it is on. One that only rests on the list does not when the rows move under it: the
  // browser reports the row that came to lie there all the same, and Enter would then pick that one, not the keyboard's. So a row
  // counts only when the pointer is somewhere else than it was last seen on this open list.
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const onPointer = (e: ReactMouseEvent<HTMLUListElement>) => {
    const last = pointerAt.current;
    pointerAt.current = { x: e.clientX, y: e.clientY };
    if (!last || (last.x === e.clientX && last.y === e.clientY)) return;
    const index = optionRefs.current.findIndex((row) => row?.contains(e.target as Node));
    const row = options[index];
    if (row && !passedOver(row)) setActiveIdx(index);
  };
  const openList = () => {
    pointerAt.current = null;
    setActiveIdx(selectedIndex >= 0 ? selectedIndex : Math.max(0, nextFrom(0, 1)));
    setOpen(true);
  };
  const commit = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    setOpen(false);
    triggerRef.current?.focus();
    if (option.value !== value) onValueChange(option.value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = nextFrom(activeIdx + step, step);
      if (next >= 0) setActiveIdx(next);
    } else if (e.key === 'Home' || e.key === 'End') {
      if (!open) return;
      e.preventDefault();
      const next = e.key === 'Home' ? nextFrom(0, 1) : nextFrom(options.length - 1, -1);
      if (next >= 0) setActiveIdx(next);
    } else if (e.key === 'Enter' || e.key === ' ') {
      // A button would click itself on Enter or Space; the list decides instead.
      e.preventDefault();
      if (open) commit(activeIdx);
      else openList();
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    } else if (e.key === 'Tab' && open) {
      setOpen(false);
    }
  };

  // Focus leaving the field (Tab, a click elsewhere) closes the list; the value stands.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!open) return;
    const next = e.relatedTarget as Node | null;
    if (next && rootRef.current?.contains(next)) return;
    setOpen(false);
  };

  // REQUIRED: the browser refuses the form on the proxy and focuses it; the proxy hands that focus to the trigger.
  const onProxyInvalid = (e: FormEvent<HTMLInputElement>) => {
    const proxy = e.currentTarget;
    const first = proxy.form
      ? Array.from(proxy.form.elements).find((el) => {
          const control = el as HTMLInputElement;
          return control.willValidate && control.validity && !control.validity.valid;
        })
      : proxy;
    if (first === proxy) triggerRef.current?.focus();
  };

  const chosenHelp = showChosenDescription && selected?.description ? selected.description : null;

  const renderOption = (i: number) => {
    const o = options[i]!;
    const isSelected = o.value === value;
    const isActive = i === activeIdx;
    const text = o.disabled && o.disabledReason ? o.disabledReason : o.description;
    return (
      <li
        key={o.value}
        id={optionId(i)}
        ref={(el) => {
          optionRefs.current[i] = el;
        }}
        role="option"
        aria-selected={isSelected}
        aria-disabled={o.disabled || undefined}
        data-value={o.value}
        // Keep focus on the trigger: a press here is a pick, not a move of focus.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => commit(i)}
        className={cn(
          'flex items-start gap-2 rounded px-2 py-2 pointer-coarse:min-h-11',
          o.group != null && 'pl-4',
          // Grey, and still readable: a faded row would take its reason below the contrast of ordinary small text.
          o.disabled ? 'cursor-not-allowed bg-muted text-muted-foreground' : 'cursor-pointer',
          isActive && (o.disabled ? 'ring-2 ring-inset ring-ring' : 'bg-accent text-accent-foreground'),
        )}
      >
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {isSelected && <Check data-selected-tick="" className="size-4 text-primary" />}
        </span>
        <span className="min-w-0 flex-1">
          <span data-option-label="" className={cn('block font-medium', isSelected && !o.disabled && 'text-primary')}>
            {o.label}
          </span>
          {text && (
            <span data-option-description="" className="block whitespace-normal break-words text-xs text-muted-foreground">
              {text}
            </span>
          )}
        </span>
      </li>
    );
  };

  return (
    <div className={cn('flex w-full max-w-md flex-col gap-1.5', className)} data-testid={testId}>
      <span className="text-xs font-medium text-muted-foreground">
        <span id={labelId}>{label}</span>
        {requiredMark ? <RequiredMark /> : null}
      </span>
      <div ref={rootRef} className="relative" {...{ [ENTER_OWNER_ATTR]: 'described-select' }} onBlur={onBlur}>
        {name !== undefined && <input type="hidden" name={name} value={value} />}
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-labelledby={labelId}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeIdx >= 0 ? optionId(activeIdx) : undefined}
          aria-describedby={chosenHelp ? helpId : undefined}
          aria-required={required || undefined}
          className={cn(inputCls, 'items-center justify-between gap-2 text-left')}
          onClick={() => (open ? setOpen(false) : openList())}
          onKeyDown={onKeyDown}
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>{selected?.label ?? placeholder ?? ''}</span>
          <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 opacity-60 transition-transform', open && 'rotate-180')} />
        </button>
        {/* After the trigger: the proxy only carries `required` for the browser's constraint validation. */}
        {required && (
          <input
            tabIndex={-1}
            aria-hidden="true"
            required
            value={selected ? value : ''}
            onChange={() => {}}
            onInvalid={onProxyInvalid}
            onFocus={() => triggerRef.current?.focus()}
            data-described-select-required=""
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
          />
        )}
        {open && (
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-labelledby={labelId}
            tabIndex={-1}
            onMouseOver={onPointer}
            onMouseMove={onPointer}
            className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-md border border-border bg-card p-1 text-sm shadow-lg"
          >
            {runsOf(options).map((run) =>
              run.group == null ? run.indexes.map(renderOption) : (
                <li key={`${baseId}-group-${run.indexes[0]}`} role="presentation">
                  <ul role="group" aria-labelledby={`${baseId}-group-${run.indexes[0]}`}>
                    <li
                      id={`${baseId}-group-${run.indexes[0]}`}
                      role="presentation"
                      data-option-group=""
                      className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground"
                    >
                      {run.group}
                    </li>
                    {run.indexes.map(renderOption)}
                  </ul>
                </li>
              ),
            )}
          </ul>
        )}
      </div>
      {chosenHelp && (
        <p id={helpId} data-described-select-help="" className="text-xs text-muted-foreground">
          {chosenHelp}
        </p>
      )}
    </div>
  );
}
