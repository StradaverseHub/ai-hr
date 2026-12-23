'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Badge, inputCls } from '@/components/ui';
import { NoSearchResults } from '@/components/ui/no-search-results';
import { cn } from '@/lib/utils';

export type SharedGroupTypeChoice = {
  id: string;
  name: string;
  /** An archived leave type the group still holds. It stays until it is removed and saved. */
  archived: boolean;
  /** The other group that holds it: shown, greyed out, never chosen. */
  heldBy: string | null;
};

/**
 * 0fad018e — the leave types of a shared group: the chosen ones as removable chips, then the whole list to tick. A type in
 * another group stays in its place, greyed out, and names that group.
 *
 * The chips and the list each keep one height and scroll inside it, and the list never re-sorts, so ticking a row moves
 * nothing under the pointer.
 */
export function SharedGroupTypePicker({
  options,
  selected,
  onChange,
  describedBy,
  invalid,
}: {
  options: SharedGroupTypeChoice[];
  selected: readonly string[];
  onChange: (ids: string[]) => void;
  describedBy: string;
  invalid: boolean;
}) {
  const t = useTranslations('admin.leave.sharedGroup');
  const [query, setQuery] = useState('');
  const chips = useRef<HTMLUListElement>(null);
  const chosen = new Set(selected);
  const text = query.trim().toLowerCase();
  const shown = options.filter((option) => option.name.toLowerCase().includes(text));
  const addable = shown.filter((option) => option.heldBy === null && !option.archived && !chosen.has(option.id));
  // Always in the list's order, so the same choice reads the same however it was made.
  const change = (next: ReadonlySet<string>) => onChange(options.filter((option) => next.has(option.id)).map((option) => option.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    change(next);
  };

  return (
    <div className="space-y-3">
      <ul
        ref={chips}
        tabIndex={-1}
        aria-label={t('membersLabel')}
        data-testid="shared-group-chips"
        className="flex h-[5.25rem] flex-wrap content-start gap-2 overflow-y-auto outline-none"
      >
        {selected.length === 0 && <li className="py-1.5 text-sm text-muted-foreground">{t('typesNone')}</li>}
        {options.filter((option) => chosen.has(option.id)).map((option) => (
          <li key={option.id} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card pl-3 pr-1 text-sm">
            {option.name}
            {option.archived && <Badge>{t('inactive')}</Badge>}
            <button
              type="button"
              aria-label={t('memberRemove', { type: option.name })}
              onClick={() => { toggle(option.id, false); chips.current?.focus(); }}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>

      <div
        role="group"
        aria-label={t('section.types')}
        aria-describedby={describedBy}
        className={cn('rounded-md border', invalid ? 'border-destructive' : 'border-border')}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border p-2">
          <input
            type="search"
            value={query}
            placeholder={t('typesSearch')}
            aria-label={t('typesSearch')}
            data-shared-group-field="leaveTypeIds"
            className={cn(inputCls, 'w-full flex-1 sm:min-w-56')}
            onChange={(event) => setQuery(event.target.value)}
            // Enter searches; it must not save the group.
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
          />
          <button
            type="button"
            disabled={addable.length === 0}
            onClick={() => change(new Set([...chosen, ...addable.map((option) => option.id)]))}
            className="text-sm font-medium text-primary underline underline-offset-4 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
          >
            {t('typesSelectShown')}
          </button>
          <span aria-live="polite" data-testid="shared-group-type-count" className="min-w-28 text-right text-sm tabular-nums text-muted-foreground">
            {t('typesCount', { count: selected.length })}
          </span>
        </div>
        <ul className="h-80 divide-y divide-border overflow-y-auto overscroll-contain">
          {options.length === 0 && <li className="p-3 text-sm text-muted-foreground">{t('typesEmpty')}</li>}
          {options.length > 0 && shown.length === 0 && <li><NoSearchResults /></li>}
          {shown.map((option) => {
            const taken = option.heldBy !== null;
            const reason = `shared-group-type-${option.id}`;
            return (
              <li key={option.id}>
                <label className={cn('flex items-start gap-3 px-3 py-2.5 text-sm', taken ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-accent/50')}>
                  <input
                    type="checkbox"
                    name="leaveTypeIds"
                    value={option.id}
                    checked={chosen.has(option.id)}
                    disabled={taken}
                    aria-describedby={taken ? reason : undefined}
                    onChange={(event) => toggle(option.id, event.target.checked)}
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className={cn('flex flex-wrap items-center gap-2', taken && 'text-muted-foreground/70')}>
                      {option.name}
                      {option.archived && <Badge>{t('inactive')}</Badge>}
                    </span>
                    {taken && <span id={reason} className="mt-0.5 block text-xs text-muted-foreground">{t('typeTaken', { group: option.heldBy ?? '' })}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
