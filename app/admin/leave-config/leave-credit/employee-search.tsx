'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { inputCls } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';
import { employeeLabel } from '@/lib/employee-code';
import type { CreditEmployee, SearchCreditEmployees } from '@/lib/leave-credit-movements';
import { cn } from '@/lib/utils';
import { useAnswer } from '../entitlement-tables/use-answer';

const PAUSE_MS = 250;

/**
 * 939767d3 — THE EMPLOYEE FILTER, of the list and of the Audit History panel: a search by name or Employee ID. The server answers
 * with the employees this administrator looks after, a few at a time, so the page never carries everybody.
 *
 * What is typed is not a choice: until somebody is picked the field keeps who was chosen before, and leaving it puts that name
 * back. Emptying the field, or the cross, chooses nobody.
 */
export function EmployeeSearch({
  id,
  name,
  value,
  onChange,
  search,
}: {
  id: string;
  /** Set where the field is part of a form that is sent. */
  name?: string;
  value: CreditEmployee | null;
  onChange: (employee: CreditEmployee | null) => void;
  search: SearchCreditEmployees;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tl = useTranslations('components.pagedSearch');
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** What is being typed; null while the field shows who is chosen. */
  const [typed, setTyped] = useState<string | null>(null);
  const [asked, setAsked] = useState('');
  const [active, setActive] = useState(0);

  const text = (typed ?? '').trim();
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const answer = useAnswer(text !== '' && asked === text ? text : null, search);
  const open = text !== '';
  const found = answer.value?.rows ?? [];
  const at = Math.min(active, found.length - 1);
  useFitToView(open, list, `${found.length} ${answer.error}`);

  const choose = (employee: CreditEmployee | null) => {
    setTyped(null);
    setActive(0);
    onChange(employee);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') setTyped(null);
    else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && found.length > 0) setActive((at + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
    // While somebody is being looked for, Enter chooses; it never sends the form with a name nobody picked.
    else if (event.key === 'Enter') {
      if (found[at]) choose(found[at]);
    } else return;
    event.preventDefault();
  };

  return (
    <div
      ref={box}
      className="relative"
      onBlur={(event) => {
        if (!box.current?.contains(event.relatedTarget)) setTyped(null);
      }}
    >
      {name && <input type="hidden" name={name} value={value?.id ?? ''} />}
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && found[at] ? `${listId}-${at}` : undefined}
        placeholder={t('add.employeePlaceholder')}
        title={typed === null && value ? employeeLabel(value.employeeCode, value.name) : undefined}
        value={typed ?? (value ? employeeLabel(value.employeeCode, value.name) : '')}
        onChange={(event) => {
          setTyped(event.target.value);
          setActive(0);
          if (event.target.value.trim() === '' && value) onChange(null);
        }}
        onKeyDown={onKeyDown}
        className={cn(inputCls, 'truncate pr-8')}
      />
      {(value !== null || open) && (
        <button
          type="button"
          aria-label={`${t('filterClear')}: ${t('filterEmployee')}`}
          onClick={() => {
            choose(null);
            input.current?.focus();
          }}
          className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
      {open && (
        <div
          ref={list}
          className="absolute left-0 z-50 mt-1 max-h-80 w-full min-w-[min(20rem,80vw)] overflow-y-auto rounded-md border border-border bg-popover text-sm text-popover-foreground shadow-lg"
          data-testid="credit-employee-results"
        >
          <div id={listId} role="listbox" aria-label={t('filterEmployee')} aria-busy={answer.busy}>
            {found.map((employee, i) => (
              <button
                key={employee.id}
                id={`${listId}-${i}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={i === at}
                onMouseEnter={() => setActive(i)}
                // Before the field loses focus, which would close the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(employee);
                }}
                className={cn('block w-full px-3 py-2 text-left [overflow-wrap:anywhere]', i === at && 'bg-muted')}
              >
                <span className="block font-medium text-foreground">{employee.name}</span>
                <span className="block text-xs text-muted-foreground">{employee.employeeCode ?? '—'}</span>
              </button>
            ))}
          </div>
          {answer.error !== null ? (
            <p role="alert" className="px-3 py-3 text-muted-foreground">
              {tl('failed')}{' '}
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  answer.retry();
                }}
                className="font-medium text-primary underline underline-offset-4"
              >
                {tl('retry')}
              </button>
            </p>
          ) : answer.value === undefined ? (
            <p role="status" className="px-3 py-3 text-muted-foreground">{tl('loading')}</p>
          ) : found.length === 0 ? (
            <p role="status" className="px-3 py-3 text-muted-foreground">{t('add.noResults')}</p>
          ) : (
            answer.value.more && <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">{t('moreEmployees')}</p>
          )}
        </div>
      )}
    </div>
  );
}
