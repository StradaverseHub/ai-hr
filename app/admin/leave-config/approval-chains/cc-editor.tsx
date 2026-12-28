'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button, inputCls } from '@/components/ui';
import { LEAVE_CC_MAX_SOURCES, type LeaveCcSource } from '@/lib/leave-approval-cc';
import { moveItem } from './level-draft';
import type { ApprovalCcLabels } from './labels';
import { ChosenPeople, EmployeeTable, personLabel, type People, type SearchPeople } from './people';

/**
 * d2736b4c — section 3, "CC". Who is copied by email when a level approves or rejects, or the request is
 * cancelled or withdrawn. Two kinds of source: the applicant's Direct Superior (resolved per request) and
 * named employees. CC never grants an approval or access to the request; the server freezes the resolved
 * people on each request at submission.
 *
 * fda51b37 — the sources are ordered cards with Move up / Move down, in the order they are stored (the stored
 * shape is unchanged, one entry per person). Typed-in addresses stay out by decision (D2).
 *
 * bf9cab9e — people are found by the server a page at a time (./people) and several can be ticked before Add.
 */
const ccKey = (source: LeaveCcSource) => (source.kind === 'direct_manager' ? source.kind : source.employmentId);

export function TemplateCcEditor({
  value,
  onChange,
  people,
  search,
  labels,
}: {
  value: LeaveCcSource[];
  onChange: (next: LeaveCcSource[]) => void;
  people: People;
  search: SearchPeople;
  labels: ApprovalCcLabels;
}) {
  const t = useTranslations('leaveApprovalTemplates.cc');
  const tp = useTranslations('leaveApprovalTemplates.people');
  const root = useId();
  const [adding, setAdding] = useState<LeaveCcSource['kind'] | null>(null);
  /** Ticked in the open panel and not added yet. */
  const [ticked, setTicked] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const focusNext = useRef<string[]>([]);
  useEffect(() => {
    const ids = focusNext.current;
    focusNext.current = [];
    for (const id of ids) {
      const element = document.getElementById(`${root}${id}`);
      if (!element || (element as HTMLButtonElement).disabled) continue;
      element.focus();
      return;
    }
  }, [value, adding, ticked, root]);

  const chosen = new Set(value.map(ccKey));
  const hasSuperior = chosen.has('direct_manager');
  const atLimit = value.length >= LEAVE_CC_MAX_SOURCES;
  const change = (next: LeaveCcSource[], say: string, focus: string[]) => {
    focusNext.current = focus;
    setAnnouncement(say);
    onChange(next);
  };
  const isLeft = (id: string) => people.byId.get(id)?.left === true;
  const nameOf = (id: string) => { const person = people.byId.get(id); return person ? personLabel(person) : t('employeeUnavailable'); };
  const show = (kind: LeaveCcSource['kind'] | null, focus: string) => {
    focusNext.current = [focus];
    setTicked([]);
    setAdding(kind);
  };
  const add = (sources: LeaveCcSource[]) => {
    const fresh = sources.filter((source) => !chosen.has(ccKey(source))).slice(0, LEAVE_CC_MAX_SOURCES - value.length);
    if (!fresh.length) return;
    setAdding(null);
    setTicked([]);
    change([...value, ...fresh], fresh.length === 1 ? t('added', { position: value.length + 1 }) : t('addedSeveral', { count: fresh.length }), [ccKey(fresh[0])]);
  };
  const move = (from: number, to: number) => {
    const key = ccKey(value[from]);
    change(moveItem(value, from, to), t('moved', { from: from + 1, to: to + 1 }), to > from ? [`${key}-down`, `${key}-up`] : [`${key}-up`, `${key}-down`]);
  };
  const remove = (index: number) => {
    const next = value.filter((_, i) => i !== index);
    change(next, t('removed', { position: index + 1 }), [next[index] ? ccKey(next[index]) : 'add']);
  };

  const type = (
    <div className="space-y-1 text-sm">
      <label className="font-medium" htmlFor={`${root}type`}>{t('type')}</label>
      <select id={`${root}type`} className={`${inputCls} min-h-11`} value={adding ?? ''} onChange={(e) => show(e.target.value as LeaveCcSource['kind'], 'type')}>
        <option value="direct_manager" disabled={hasSuperior}>{labels.directSuperior}</option>
        <option value="specific_employee">{labels.employees}</option>
      </select>
    </div>
  );
  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-muted px-3 py-2 text-sm">{t('notifyOnly')}</p>
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">{labels.none}</p>
      ) : (
        <ol className="divide-y divide-border border-y border-border" aria-label={t('list')}>
          {value.map((source, index) => {
            const key = ccKey(source);
            const person = source.kind === 'specific_employee' ? nameOf(source.employmentId) : '';
            const title = source.kind === 'direct_manager' ? labels.directSuperior : labels.employees;
            const named = { position: index + 1, source: source.kind === 'direct_manager' ? title : person };
            return (
              <li key={key} id={`${root}${key}`} tabIndex={-1} aria-label={t('recipientName', { ...named, total: value.length })}
                className="flex flex-wrap items-center gap-3 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm">{index + 1}</span>
                <span className="min-w-0 flex-1 basis-48 break-words">
                  <span className="font-semibold">{title}</span>{' '}
                  <span className="text-muted-foreground">{source.kind === 'direct_manager' ? labels.directSuperiorOption : person}</span>
                  {source.kind === 'specific_employee' && isLeft(source.employmentId) && <Badge variant="danger" className="ml-2">{tp('left')}</Badge>}
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" className="size-11 shrink-0 px-0" id={`${root}${key}-up`} disabled={index === 0} aria-label={t('moveUp', named)} onClick={() => move(index, index - 1)}><span aria-hidden="true">↑</span></Button>
                  <Button type="button" variant="secondary" className="size-11 shrink-0 px-0" id={`${root}${key}-down`} disabled={index === value.length - 1} aria-label={t('moveDown', named)} onClick={() => move(index, index + 1)}><span aria-hidden="true">↓</span></Button>
                  <Button type="button" variant="secondary" className="min-h-11" aria-label={t('removeRecipient', named)} onClick={() => remove(index)}>{labels.remove}</Button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {atLimit ? (
        <p role="note" className="text-sm text-muted-foreground">{labels.limit}</p>
      ) : (
        <Button type="button" variant="outline" className="min-h-11" id={`${root}add`} aria-expanded={adding !== null} aria-controls={adding !== null ? `${root}adding` : undefined}
          onClick={() => (adding === null ? show(hasSuperior ? 'specific_employee' : 'direct_manager', 'type') : show(null, 'add'))}>
          <span aria-hidden="true">+</span>{t('add')}
        </Button>
      )}
      {adding !== null && !atLimit && (
        <div id={`${root}adding`} role="group" aria-label={t('add')} className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          {adding === 'direct_manager' ? (
            <>
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">{type}</div>
              <p className="text-xs text-muted-foreground">{labels.directSuperiorOption}</p>
            </>
          ) : (
            <>
              <EmployeeTable search={search} searchId={`${root}search`} lead={type} chosen={new Set(ticked)}
                blocked={(id) => (chosen.has(id) ? t('already') : null)} full={value.length + ticked.length >= LEAVE_CC_MAX_SOURCES}
                onToggle={(person, on) => {
                  people.remember([person]);
                  setTicked((now) => (on ? [...now.filter((id) => id !== person.id), person.id] : now.filter((id) => id !== person.id)));
                }} />
              <ChosenPeople ids={ticked} nameOf={nameOf} isLeft={isLeft} domId={(id, part) => `${root}${id}-ticked-${part}`}
                onRemove={(i) => {
                  const next = ticked.filter((_, x) => x !== i);
                  focusNext.current = next[i] ? [`${next[i]}-ticked-remove`] : ['search'];
                  setTicked(next);
                }} />
            </>
          )}
          <Button type="button" className="min-h-11" disabled={adding === 'specific_employee' && ticked.length === 0}
            onClick={() => add(adding === 'direct_manager' ? [{ kind: 'direct_manager' }] : ticked.map((employmentId) => ({ kind: 'specific_employee', employmentId })))}>
            {t('confirmAdd')}
          </Button>
        </div>
      )}
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-announcement="approval-cc">{announcement}</p>
    </div>
  );
}
