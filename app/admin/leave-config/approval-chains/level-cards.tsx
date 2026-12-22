'use client';

import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, Button, inputCls } from '@/components/ui';
import { EmployeeSearchField, type EmployeeSearchFieldLabels, type EmployeeSearchOption } from '@/components/employee-search-field';
import { LEVEL_KINDS, isDroppableLevelKind, isFixedLevelKind, type LeaveLevelKind } from '@/lib/leave-approval-kinds';
import {
  isSequential, levelIssue, moveItem, nextSourceKind, offersSequential, tooManySteps,
  type LevelDraft, type LevelMode, type SourceDraft,
} from './level-draft';
import type { ApprovalLevelLabels } from './labels';

/**
 * fda51b37 — THE APPROVAL LEVELS OF A LEAVE TEMPLATE, one card per level, laid out like the Attendance workflow's
 * (app/admin/attendance/approval-workflow/stage-editor-v4.tsx is the visual reference; nothing is shared with it,
 * because Leave has nine approver kinds and no "all, in any order").
 *
 * Each card owns its Approval mode, its Sequential Approval tick box (offered at two or more sources) and its numbered
 * approver sources. The cards edit a draft (level-draft.ts); lib/leave-approval-kinds.ts decides what is stored.
 *
 * Moving by dragging is for the pointer; Move up / Move down are the keyboard path, and every move, add and remove is
 * said in one polite live region and leaves the focus on something that still exists.
 */
const iconButton = 'size-11 shrink-0 px-0';
const MODES: LevelMode[] = ['any_one', 'all_required'];
/** How many chosen people a closed Selected Employees card names before it counts the rest. */
const NAMES_SHOWN = 3;

export function ApprovalLevelCards({
  drafts, onChange, employees, endedEmploymentIds, labels, searchLabels,
}: {
  drafts: LevelDraft[];
  onChange: (next: LevelDraft[]) => void;
  employees: EmployeeSearchOption[];
  endedEmploymentIds: string[];
  labels: ApprovalLevelLabels;
  searchLabels: EmployeeSearchFieldLabels;
}) {
  const t = useTranslations('leaveApprovalTemplates.level');
  const root = useId();
  const [announcement, setAnnouncement] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ level: string; source: string | null } | null>(null);
  const added = useRef(0);
  const focusNext = useRef<string[]>([]);
  const dom = (id: string) => `${root}${id}`;
  // The first of these that exists and can take the focus gets it, once the change is on the page.
  useEffect(() => {
    const ids = focusNext.current;
    focusNext.current = [];
    for (const id of ids) {
      const element = document.getElementById(id);
      if (!element || (element as HTMLButtonElement).disabled) continue;
      element.focus();
      return;
    }
  }, [drafts, editing]);

  const change = (next: LevelDraft[], say: string, focus: string[]) => {
    focusNext.current = focus.map(dom);
    setAnnouncement(say);
    onChange(next);
  };
  const newId = (prefix: string) => `${prefix}-new-${++added.current}`;
  const kinds = LEVEL_KINDS.filter((kind) => !isFixedLevelKind(kind) || employees.length > 0);

  const addLevel = () => {
    const id = newId('level');
    const level: LevelDraft = { id, mode: 'any_one', sequential: false, sources: [{ id: `${id}-source-0`, kind: 'hr_admin', employmentIds: [] }] };
    change([...drafts, level], t('levelAdded', { level: drafts.length + 1 }), [id]);
  };
  const removeLevel = (index: number) => {
    const next = drafts.filter((_, i) => i !== index);
    change(next, t('levelRemoved', { level: index + 1 }), next[index] ? [next[index].id] : ['add-level']);
  };
  const moveLevel = (from: number, to: number, focus: string[]) =>
    change(moveItem(drafts, from, to), t('levelMoved', { from: from + 1, to: to + 1 }), focus);
  const setLevel = (index: number, level: LevelDraft) => onChange(drafts.map((l, i) => (i === index ? level : l)));
  const setSources = (index: number, sources: SourceDraft[], say: string, focus: string[]) =>
    change(drafts.map((l, i) => (i === index ? { ...l, sources } : l)), say, focus);

  const steps = tooManySteps(drafts);
  return (
    <div className="space-y-4">
      {drafts.length === 0 && <p role="note" className="text-sm text-muted-foreground">{t('noLevels')}</p>}
      {drafts.map((level, index) => (
        <LevelCard
          key={level.id}
          level={level}
          index={index}
          total={drafts.length}
          kinds={kinds}
          employees={employees}
          endedEmploymentIds={endedEmploymentIds}
          labels={labels}
          searchLabels={searchLabels}
          dom={dom}
          editing={editing}
          onEditing={(id, focus) => { focusNext.current = [dom(focus)]; setEditing(id); }}
          onChange={(next, focus) => { if (focus) focusNext.current = focus.map(dom); setLevel(index, next); }}
          onRemove={() => removeLevel(index)}
          onMove={(to) => moveLevel(index, to, to > index ? [`${level.id}-down`, `${level.id}-up`] : [`${level.id}-up`, `${level.id}-down`])}
          onAddSource={() => {
            const source: SourceDraft = { id: newId(`${level.id}-source`), kind: nextSourceKind(level, kinds), employmentIds: [] };
            setEditing(source.id);
            setSources(index, [...level.sources, source], t('sourceAdded', { position: level.sources.length + 1 }), [source.id]);
          }}
          onRemoveSource={(position) => {
            const sources = level.sources.filter((_, i) => i !== position);
            setSources(index, sources, t('sourceRemoved', { position: position + 1 }), [sources[position]?.id ?? `${level.id}-add`]);
          }}
          onMoveSource={(from, to) => {
            const id = level.sources[from].id;
            setSources(index, moveItem(level.sources, from, to), t('sourceMoved', { from: from + 1, to: to + 1 }),
              to > from ? [`${id}-down`, `${id}-up`] : [`${id}-up`, `${id}-down`]);
          }}
          drag={{
            level: () => setDrag({ level: level.id, source: null }),
            source: (id) => setDrag({ level: level.id, source: id }),
            end: () => setDrag(null),
            overLevel: !!drag && drag.source === null,
            overSource: !!drag && drag.source !== null && drag.level === level.id,
            dropLevel: () => {
              const from = drafts.findIndex((l) => l.id === drag?.level);
              if (drag?.source === null && from >= 0 && from !== index) moveLevel(from, index, []);
              setDrag(null);
            },
            dropSource: (to) => {
              const from = level.sources.findIndex((s) => s.id === drag?.source);
              if (from >= 0 && from !== to) setSources(index, moveItem(level.sources, from, to), t('sourceMoved', { from: from + 1, to: to + 1 }), []);
              setDrag(null);
            },
          }}
        />
      ))}
      {steps !== null && <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">{t('tooManySteps', { count: steps })}</p>}
      <Button type="button" id={dom('add-level')} className="min-h-11 w-full" onClick={addLevel}>
        <span aria-hidden="true">+</span>{t('addLevel')}
      </Button>
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-announcement="approval-levels">{announcement}</p>
    </div>
  );
}

type DragHandlers = {
  level: () => void; source: (id: string) => void; end: () => void;
  overLevel: boolean; overSource: boolean; dropLevel: () => void; dropSource: (to: number) => void;
};
const dropTarget = (active: boolean, drop: () => void) => ({
  onDragOver: (e: DragEvent) => { if (active) { e.preventDefault(); e.stopPropagation(); } },
  onDrop: (e: DragEvent) => { if (active) { e.preventDefault(); e.stopPropagation(); drop(); } },
});
function DragHandle({ onStart, onEnd }: { onStart: () => void; onEnd: () => void }) {
  return (
    <span aria-hidden="true" draggable onDragStart={(e) => { e.dataTransfer?.setData('text/plain', ''); onStart(); }} onDragEnd={onEnd}
      className="inline-flex min-h-11 shrink-0 cursor-grab select-none items-center px-1 text-muted-foreground active:cursor-grabbing">⋮⋮</span>
  );
}

function LevelCard({
  level, index, total, kinds, employees, endedEmploymentIds, labels, searchLabels, dom, editing, onEditing, onChange, onRemove, onMove,
  onAddSource, onRemoveSource, onMoveSource, drag,
}: {
  level: LevelDraft; index: number; total: number; kinds: readonly LeaveLevelKind[]; employees: EmployeeSearchOption[]; endedEmploymentIds: string[];
  labels: ApprovalLevelLabels; searchLabels: EmployeeSearchFieldLabels; dom: (id: string) => string;
  editing: string | null; onEditing: (id: string | null, focus: string) => void;
  onChange: (next: LevelDraft, focus?: string[]) => void; onRemove: () => void; onMove: (to: number) => void;
  onAddSource: () => void; onRemoveSource: (position: number) => void; onMoveSource: (from: number, to: number) => void; drag: DragHandlers;
}) {
  const t = useTranslations('leaveApprovalTemplates.level');
  const n = index + 1;
  const issue = levelIssue(level);
  const locked = level.mode === 'all_required' && offersSequential(level);
  const ids = { title: dom(`${level.id}-title`), sequential: dom(`${level.id}-sequential`), locked: dom(`${level.id}-locked`), issue: dom(`${level.id}-issue`) };
  const summary = [
    level.mode === 'all_required' ? t('modeAll') : t('modeAnyOne'),
    ...(isSequential(level) ? [t('inOrder')] : []),
    t('sourceCount', { count: level.sources.length }),
  ].join(' · ');
  const issueText = issue && (issue.code === 'no_source' ? t('issueNoSource') : issue.code === 'incomplete' ? t('issueIncomplete') : t('issueAllNeedsSources'));
  return (
    <section id={dom(level.id)} tabIndex={-1} aria-labelledby={ids.title} {...dropTarget(drag.overLevel, drag.dropLevel)}
      className="overflow-hidden rounded-xl border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/60 px-3 py-2">
        <DragHandle onStart={drag.level} onEnd={drag.end} />
        <h3 id={ids.title} className="text-base font-semibold">{labels.levelTemplate.replace('{n}', String(n))}</h3>
        <span className="text-sm text-muted-foreground">{summary}</span>
        {issue && <Badge variant="warning">{t('needsAttention')}</Badge>}
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="secondary" className={iconButton} id={dom(`${level.id}-up`)} disabled={index === 0} aria-label={t('moveLevelUp', { level: n })} onClick={() => onMove(index - 1)}><span aria-hidden="true">↑</span></Button>
          <Button type="button" variant="secondary" className={iconButton} id={dom(`${level.id}-down`)} disabled={index === total - 1} aria-label={t('moveLevelDown', { level: n })} onClick={() => onMove(index + 1)}><span aria-hidden="true">↓</span></Button>
          <Button type="button" variant="secondary" className={iconButton} aria-label={t('removeLevel', { level: n })} onClick={onRemove}><span aria-hidden="true">×</span></Button>
        </span>
      </div>
      <div className="space-y-4 p-4">
        <fieldset className="rounded-lg border border-border px-3 pb-2">
          <legend className="px-1 text-sm font-semibold">{t('modeLegend')}</legend>
          {MODES.map((mode) => {
            const help = dom(`${level.id}-${mode}-help`);
            return (
              <label key={mode} className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm">
                <input type="radio" className="mt-0.5 size-4 shrink-0" name={dom(`${level.id}-mode`)} checked={level.mode === mode} aria-describedby={help}
                  aria-label={mode === 'any_one' ? t('modeAnyOne') : t('modeAll')} onChange={() => onChange({ ...level, mode })} />
                <span>
                  <span className="block font-medium">{mode === 'any_one' ? t('modeAnyOne') : t('modeAll')}</span>
                  <span id={help} className="block text-xs text-muted-foreground">{mode === 'any_one' ? t('modeAnyOneHint') : t('modeAllHint')}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        {offersSequential(level) && (
          <div className="rounded-lg border border-border px-3">
            <label className={`flex min-h-11 items-start gap-3 py-2 text-sm ${locked ? '' : 'cursor-pointer'}`}>
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isSequential(level)} disabled={locked} aria-label={t('sequential')}
                aria-describedby={locked ? `${ids.sequential} ${ids.locked}` : ids.sequential} onChange={(e) => onChange({ ...level, sequential: e.target.checked })} />
              <span>
                <span className="block font-medium">{t('sequential')}</span>
                <span id={ids.sequential} className="block text-xs text-muted-foreground">{t('sequentialHint')}</span>
                {locked && <span id={ids.locked} className="block text-xs text-amber-800 dark:text-amber-300">{t('sequentialLocked')}</span>}
              </span>
            </label>
          </div>
        )}
        <div className="space-y-3">
          <h4 className="text-sm font-semibold">{t('sources')}</h4>
          {level.sources.length > 0 && (
            <ol className="divide-y divide-border border-y border-border" aria-label={t('sourcesOf', { level: n })}>
              {level.sources.map((source, position) => (
                <SourceCard
                  key={source.id}
                  source={source}
                  position={position}
                  level={level}
                  kinds={kinds}
                  employees={employees}
                  endedEmploymentIds={endedEmploymentIds}
                  labels={labels}
                  searchLabels={searchLabels}
                  dom={dom}
                  open={editing === source.id}
                  onOpen={(open) => onEditing(open ? source.id : null, open ? `${source.id}-type` : `${source.id}-edit`)}
                  onChange={(next, focus) => onChange({ ...level, sources: level.sources.map((s) => (s.id === source.id ? next : s)) }, focus)}
                  onRemove={() => onRemoveSource(position)}
                  onMove={(to) => onMoveSource(position, to)}
                  issue={issue && issue.source === position ? <p id={dom(`${source.id}-issue`)} className="text-sm font-medium text-amber-800 dark:text-amber-300">{issueText}</p> : null}
                  drag={drag}
                />
              ))}
            </ol>
          )}
          {issue?.source === null && <p id={ids.issue} className="text-sm font-medium text-amber-800 dark:text-amber-300">{issueText}</p>}
          <Button type="button" variant="outline" id={dom(`${level.id}-add`)} className="min-h-11 border-dashed"
            aria-describedby={issue?.source === null ? ids.issue : undefined} aria-label={t('addSourceTo', { level: n })} onClick={onAddSource}>
            <span aria-hidden="true">+</span>{t('addSource')}
          </Button>
        </div>
      </div>
    </section>
  );
}

function SourceCard({
  source, position, level, kinds, employees, endedEmploymentIds, labels, searchLabels, dom, open, onOpen, onChange, onRemove, onMove, issue, drag,
}: {
  source: SourceDraft; position: number; level: LevelDraft; kinds: readonly LeaveLevelKind[]; employees: EmployeeSearchOption[]; endedEmploymentIds: string[];
  labels: ApprovalLevelLabels; searchLabels: EmployeeSearchFieldLabels; dom: (id: string) => string; open: boolean; onOpen: (open: boolean) => void;
  onChange: (next: SourceDraft, focus?: string[]) => void; onRemove: () => void; onMove: (to: number) => void; issue: ReactNode; drag: DragHandlers;
}) {
  const t = useTranslations('leaveApprovalTemplates.level');
  const n = position + 1;
  const fixed = isFixedLevelKind(source.kind);
  const name = labels.kindLabels[source.kind];
  const named = { position: n, source: name };
  const employeeOf = (id: string) => employees.find((e) => e.value === id);
  const nameOf = (id: string) => {
    const employee = employeeOf(id);
    if (!employee) return t('employeeUnavailable');
    return employee.employeeCode ? `${employee.name} (${employee.employeeCode})` : employee.name;
  };
  const shown = source.employmentIds.slice(0, NAMES_SHOWN).map(nameOf).join(', ');
  const people = source.employmentIds.length > NAMES_SHOWN ? t('namesAndMore', { names: shown, count: source.employmentIds.length - NAMES_SHOWN }) : shown;
  const ended = source.employmentIds.filter((id) => endedEmploymentIds.includes(id));
  const usedKinds = new Set(level.sources.filter((s) => s.id !== source.id).map((s) => s.kind));
  const usedPeople = new Set(level.sources.flatMap((s) => s.employmentIds));
  const [picker, setPicker] = useState(0);
  const issueId = issue ? dom(`${source.id}-issue`) : undefined;
  const badge = fixed ? labels.badgeFixed : isDroppableLevelKind(source.kind) ? labels.badgeDynamic : t('badgeRole');
  const setPeople = (employmentIds: string[], focus: string[]) => onChange({ ...source, employmentIds }, focus);
  const search = `${source.id}-search`;
  const personId = (id: string, part: 'up' | 'down' | 'remove') => `${source.id}-${id}-${part}`;
  const removePerson = (i: number) => {
    const next = source.employmentIds.filter((_, x) => x !== i);
    setPeople(next, next[i] ? [personId(next[i], 'remove')] : [search]);
  };
  return (
    <li id={dom(source.id)} tabIndex={-1} aria-label={t('sourceName', { position: n, total: level.sources.length, source: name })}
      {...dropTarget(drag.overSource, () => drag.dropSource(position))}
      className="space-y-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex flex-wrap items-center gap-3">
        <DragHandle onStart={() => drag.source(source.id)} onEnd={drag.end} />
        <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{n}</span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{name}<Badge variant={fixed ? 'warning' : 'info'}>{badge}</Badge></p>
          {fixed ? (
            <p className="break-words text-xs text-muted-foreground">
              {source.employmentIds.length === 0 ? t('noEmployees') : t('employeeCount', { count: source.employmentIds.length, names: people })}
              {source.employmentIds.length > 0 && !open && (
                <button type="button" className="ml-2 inline-flex min-h-11 items-center text-primary underline underline-offset-4" aria-label={t('reviewEmployees', named)} onClick={() => onOpen(true)}>{t('review')}</button>
              )}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{labels.hints[source.kind]}</p>
          )}
        </div>
        <span className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="min-h-11" id={dom(`${source.id}-edit`)} aria-expanded={open} aria-describedby={issueId}
            aria-label={open ? t('doneSource', named) : t('editSource', named)} onClick={() => onOpen(!open)}>{open ? t('done') : t('edit')}</Button>
          <Button type="button" variant="secondary" className={iconButton} id={dom(`${source.id}-up`)} disabled={position === 0} aria-label={t('moveSourceUp', named)} onClick={() => onMove(position - 1)}><span aria-hidden="true">↑</span></Button>
          <Button type="button" variant="secondary" className={iconButton} id={dom(`${source.id}-down`)} disabled={position === level.sources.length - 1} aria-label={t('moveSourceDown', named)} onClick={() => onMove(position + 1)}><span aria-hidden="true">↓</span></Button>
          <Button type="button" variant="secondary" className="min-h-11" aria-label={t('removeSource', named)} onClick={onRemove}>{t('remove')}</Button>
        </span>
      </div>
      {open && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          <div className="max-w-md space-y-1 text-sm">
            <label className="font-medium" htmlFor={dom(`${source.id}-type`)}>{t('sourceType')}</label>
            <select id={dom(`${source.id}-type`)} className={`${inputCls} min-h-11`} value={source.kind}
              onChange={(e) => onChange({ ...source, kind: e.target.value as LeaveLevelKind, employmentIds: isFixedLevelKind(e.target.value) ? source.employmentIds : [] })}>
              {kinds.map((kind) => (
                <option key={kind} value={kind} disabled={!isFixedLevelKind(kind) && usedKinds.has(kind)}>{labels.kindLabels[kind]}</option>
              ))}
            </select>
          </div>
          {fixed && (
            <div role="group" aria-label={t('employees')} aria-describedby={issueId} className="space-y-3">
              {source.employmentIds.length > 0 && (
                <ol className="space-y-2" aria-label={t('employees')}>
                  {source.employmentIds.map((id, i) => (
                    <li key={id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-1 text-sm">
                      <span className="min-w-0 flex-1 break-words">
                        {i + 1}. {nameOf(id)}
                        {endedEmploymentIds.includes(id) && <Badge variant="danger" className="ml-2">{t('employeeLeft')}</Badge>}
                      </span>
                      <Button type="button" variant="secondary" className={iconButton} id={dom(personId(id, 'up'))} disabled={i === 0} aria-label={t('moveEmployeeUp', { name: nameOf(id) })} onClick={() => setPeople(moveItem(source.employmentIds, i, i - 1), [personId(id, 'up'), personId(id, 'down')])}><span aria-hidden="true">↑</span></Button>
                      <Button type="button" variant="secondary" className={iconButton} id={dom(personId(id, 'down'))} disabled={i === source.employmentIds.length - 1} aria-label={t('moveEmployeeDown', { name: nameOf(id) })} onClick={() => setPeople(moveItem(source.employmentIds, i, i + 1), [personId(id, 'down'), personId(id, 'up')])}><span aria-hidden="true">↓</span></Button>
                      <Button type="button" variant="secondary" className="min-h-11" id={dom(personId(id, 'remove'))} aria-label={t('removeEmployee', { name: nameOf(id) })} onClick={() => removePerson(i)}>{t('remove')}</Button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="max-w-md space-y-1">
                <label className="text-sm font-medium" htmlFor={dom(search)}>{t('addEmployee')}</label>
                {/* Remounted after each choice, so the box is empty for the next person. */}
                <EmployeeSearchField key={picker} id={dom(search)} employees={employees.filter((e) => !usedPeople.has(e.value))} labels={searchLabels}
                  onValueChange={(id) => { if (!id || usedPeople.has(id)) return; setPicker((k) => k + 1); setPeople([...source.employmentIds, id], [search]); }} />
              </div>
              <p className="text-xs text-muted-foreground">{labels.fixedWarning}</p>
            </div>
          )}
        </div>
      )}
      {issue}
      {ended.length > 0 && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          {t('leftWarning', { names: ended.map(nameOf).join(', ') })}
        </p>
      )}
    </li>
  );
}
