'use client';

import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { GripVertical } from 'lucide-react';
import { Badge, Button, inputCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
import { SUPERIOR_LEVEL_KINDS, isFixedLevelKind, isOlderSourceKind, superiorDepthOf, type LeaveLevelKind } from '@/lib/leave-approval-kinds';
import {
  isHrAlternative, isSequential, levelIssue, moveItem, nextLevelKind, nextSourceKind, nextSuperiorKind, offersHrAlternative, offersSequential, tooManySteps, usedSuperiorKinds, withSources,
  type LevelDraft, type LevelMode, type SourceDraft,
} from './level-draft';
import type { ApprovalLevelLabels } from './labels';
import { ChosenPeople, EmployeeTable, personLabel, type People, type SearchPeople } from './people';

/**
 * fda51b37 — THE APPROVAL LEVELS OF A LEAVE TEMPLATE, one card per level, laid out like the Attendance workflow's
 * (app/admin/attendance/approval-workflow/stage-editor-v4.tsx is the visual reference; nothing is shared with it,
 * because Leave has more kinds of approver and its own editor for the people of a source).
 *
 * Each card owns its Approval Mode, its numbered approver sources and, under them, its Sequential Approval tick box. The box
 * always has its place, greyed while there is no order to choose, and is HR's to tick with either mode: not ticked with
 * Everyone Needs to Approve, the whole level is asked at once. The cards edit a draft (level-draft.ts);
 * lib/leave-approval-kinds.ts decides what is stored.
 *
 * bf9cab9e — Direct Superior is one source with a superior level, first to fifth. Employees are found by the server
 * (./people), so no list of employees reaches the browser.
 *
 * Revision 3 — the sources are Attendance's two, and so is the HR box of a level with one Direct Superior. A source of an older kind is
 * labelled and stays as it is until somebody changes or removes it; then it is gone from the list. A new workflow and a copy cannot be
 * saved with one (`keepsOlder` false).
 *
 * Moving by dragging is for the pointer; Move Up / Move Down are the keyboard path, and every move, add and remove is
 * said in one polite live region and leaves the focus on something that still exists.
 */
const wordButton = 'min-h-11 px-3';
const MODES: LevelMode[] = ['any_one', 'all_required'];
/** How many chosen people a closed Selected Employees card names before it counts the rest. */
const NAMES_SHOWN = 3;
/** What the Approver source list offers: Direct Superior stands for its five levels. */
const SOURCE_TYPES: readonly LeaveLevelKind[] = ['direct_manager', 'specific_employee'];
const noteCls = 'rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200';

export function ApprovalLevelCards({
  drafts, keepsOlder, onChange, people, search, labels,
}: {
  drafts: LevelDraft[];
  /** The form changes a stored workflow: the older sources it opened with may stay. */
  keepsOlder: boolean;
  onChange: (next: LevelDraft[]) => void;
  people: People;
  search: SearchPeople;
  labels: ApprovalLevelLabels;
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

  const addLevel = () => {
    const id = newId('level');
    const level: LevelDraft = { id, mode: 'any_one', sequential: false, hrAlternative: false, sources: [{ id: `${id}-source-0`, kind: nextLevelKind(drafts), employmentIds: [] }] };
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
    change(drafts.map((l, i) => (i === index ? withSources(l, sources) : l)), say, focus);

  const steps = tooManySteps(drafts);
  return (
    <div className="space-y-4">
      {drafts.length === 0 && <p role="note" className="text-sm text-muted-foreground">{t('noLevels')}</p>}
      {drafts.map((level, index) => (
        <LevelCard
          key={level.id}
          level={level}
          keepsOlder={keepsOlder}
          index={index}
          total={drafts.length}
          people={people}
          search={search}
          labels={labels}
          dom={dom}
          editing={editing}
          onEditing={(id, focus) => { focusNext.current = [dom(focus)]; setEditing(id); }}
          onChange={(next, focus) => { if (focus) focusNext.current = focus.map(dom); setLevel(index, next); }}
          onRemove={() => removeLevel(index)}
          onMove={(to) => moveLevel(index, to, to > index ? [`${level.id}-down`, `${level.id}-up`] : [`${level.id}-up`, `${level.id}-down`])}
          onAddSource={() => {
            const source: SourceDraft = { id: newId(`${level.id}-source`), kind: nextSourceKind(level), employmentIds: [] };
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
      {steps !== null && <p role="note" className={noteCls}>{t('tooManySteps', { count: steps })}</p>}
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
      className="inline-flex min-h-11 shrink-0 cursor-grab select-none items-center text-muted-foreground active:cursor-grabbing">
      {/* 86f2a191: a drawn icon, the same in both themes and at every zoom; two typed characters were not. It is no wider than they were,
          so the longest superior level still fits on its line and the card keeps its height. */}
      <GripVertical aria-hidden="true" className="pointer-events-none size-5" />
    </span>
  );
}

function LevelCard({
  level, keepsOlder, index, total, people, search, labels, dom, editing, onEditing, onChange, onRemove, onMove,
  onAddSource, onRemoveSource, onMoveSource, drag,
}: {
  level: LevelDraft; keepsOlder: boolean; index: number; total: number; people: People; search: SearchPeople;
  labels: ApprovalLevelLabels; dom: (id: string) => string;
  editing: string | null; onEditing: (id: string | null, focus: string) => void;
  onChange: (next: LevelDraft, focus?: string[]) => void; onRemove: () => void; onMove: (to: number) => void;
  onAddSource: () => void; onRemoveSource: (position: number) => void; onMoveSource: (from: number, to: number) => void; drag: DragHandlers;
}) {
  const t = useTranslations('leaveApprovalTemplates.level');
  const n = index + 1;
  const issue = levelIssue(level, keepsOlder);
  const offered = offersSequential(level), inOrder = isSequential(level), hrOffered = offersHrAlternative(level);
  const ids = { title: dom(`${level.id}-title`), hr: dom(`${level.id}-hr-help`), sequential: dom(`${level.id}-sequential`), why: dom(`${level.id}-sequential-why`), issue: dom(`${level.id}-issue`) };
  const sources = t('sourceCount', { count: level.sources.length });
  const summaries = [
    { key: 'any', text: `${t('modeAnyOne')} · ${sources}` },
    { key: 'any_in_order', text: `${t('modeAnyOne')} · ${t('inOrder')} · ${sources}` },
    { key: 'all', text: `${t('modeAll')} · ${sources}` },
    { key: 'all_in_order', text: `${t('modeAll')} · ${t('inOrder')} · ${sources}` },
  ] as const;
  // The card of an older source says itself what to do with it.
  const issueText = issue && issue.code !== 'older_source' && (issue.code === 'no_source' ? t('issueNoSource') : t('issueIncomplete'));
  return (
    <section id={dom(level.id)} tabIndex={-1} aria-labelledby={ids.title} {...dropTarget(drag.overLevel, drag.dropLevel)}
      className="overflow-hidden rounded-xl border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/60 px-2 py-2 sm:px-3">
        <DragHandle onStart={drag.level} onEnd={drag.end} />
        {/* The summary keeps the space of its longest words, and the badge its place, so a tick or a new mode moves nothing. */}
        <div className="min-w-0 flex-1 basis-48 sm:basis-64">
          <div className="flex flex-wrap items-center gap-x-2">
            <h3 id={ids.title} className="text-base font-semibold">{labels.levelTemplate.replace('{n}', String(n))}</h3>
            <span aria-hidden={issue ? undefined : true} className={issue ? '' : 'invisible'}><Badge variant="warning">{t('needsAttention')}</Badge></span>
          </div>
          <p className="text-xs text-muted-foreground"><SameSpace show={`${level.mode === 'all_required' ? 'all' : 'any'}${inOrder ? '_in_order' : ''}` as const} options={summaries} /></p>
        </div>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="outline" className={wordButton} id={dom(`${level.id}-up`)} disabled={index === 0} aria-label={t('moveLevelUp', { level: n })} onClick={() => onMove(index - 1)}>{t('moveUp')}</Button>
          <Button type="button" variant="outline" className={wordButton} id={dom(`${level.id}-down`)} disabled={index === total - 1} aria-label={t('moveLevelDown', { level: n })} onClick={() => onMove(index + 1)}>{t('moveDown')}</Button>
          <Button type="button" variant="outline" className={wordButton} aria-label={t('removeLevel', { level: n })} onClick={onRemove}>{t('removeThisLevel')}</Button>
        </span>
      </div>
      <div className="space-y-5 px-2 py-3 sm:p-4">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">{t('modeLegend')}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            {MODES.map((mode) => {
              const help = dom(`${level.id}-${mode}-help`), on = level.mode === mode;
              return (
                <label key={mode} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${on ? 'border-primary bg-primary/5' : 'border-border'}`}>
                  <input type="radio" className="mt-0.5 size-4 shrink-0" name={dom(`${level.id}-mode`)} checked={on} aria-describedby={help}
                    aria-label={mode === 'any_one' ? t('modeAnyOne') : t('modeAll')} onChange={() => onChange({ ...level, mode })} />
                  <span>
                    <span className="block font-medium">{mode === 'any_one' ? t('modeAnyOne') : t('modeAll')}</span>
                    <span id={help} className="block text-xs text-muted-foreground">{mode === 'any_one' ? t('modeAnyOneHint') : t('modeAllHint')}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="space-y-3">
          <h4 className="text-sm font-semibold">{t('sources')}</h4>
          {level.sources.length > 0 && (
            <ol className="space-y-3" aria-label={t('sourcesOf', { level: n })}>
              {level.sources.map((source, position) => (
                <SourceCard
                  key={source.id}
                  source={source}
                  position={position}
                  level={level}
                  keepsOlder={keepsOlder}
                  people={people}
                  search={search}
                  labels={labels}
                  dom={dom}
                  open={editing === source.id}
                  onOpen={(open) => onEditing(open ? source.id : null, open ? `${source.id}-type` : `${source.id}-edit`)}
                  onChange={(next, focus) => onChange(withSources(level, level.sources.map((s) => (s.id === source.id ? next : s))), focus)}
                  onRemove={() => onRemoveSource(position)}
                  onMove={(to) => onMoveSource(position, to)}
                  issue={issueText && issue?.source === position ? <p id={dom(`${source.id}-issue`)} className="text-sm font-medium text-amber-800 dark:text-amber-300">{issueText}</p> : null}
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
        {/* Both boxes always have their place, and the words of a greyed one the space of the others: choosing a mode or a source moves neither. */}
        <label className={`flex min-h-11 items-start gap-3 rounded-lg border border-border p-3 text-sm ${hrOffered ? 'cursor-pointer' : ''}`}>
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isHrAlternative(level)} disabled={!hrOffered} aria-label={t('hrAlternative')} aria-describedby={ids.hr}
            onChange={(e) => onChange({ ...level, hrAlternative: e.target.checked })} />
          <span className={hrOffered ? '' : 'text-muted-foreground'}>
            <span className="block font-medium">{t('hrAlternative')}</span>
            <span id={ids.hr} className="block text-xs text-muted-foreground">
              <SameSpace show={hrOffered ? 'what' : 'when'} options={[{ key: 'what', text: t('hrAlternativeHint') }, { key: 'when', text: t('hrAlternativeNeeds') }]} />
            </span>
          </span>
        </label>
        <label className={`flex min-h-11 items-start gap-3 rounded-lg border border-border p-3 text-sm ${offered ? 'cursor-pointer' : ''}`}>
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={inOrder} disabled={!offered} aria-label={t('sequential')}
            aria-describedby={offered ? ids.sequential : `${ids.sequential} ${ids.why}`} onChange={(e) => onChange({ ...level, sequential: e.target.checked })} />
          <span className={offered ? '' : 'text-muted-foreground'}>
            <span className="block font-medium">{t('sequential')}</span>
            <span id={ids.sequential} className="block text-xs text-muted-foreground">{t('sequentialHint')}</span>
            {/* The line keeps its place, so adding a source moves nothing below it. */}
            <span id={ids.why} className="mt-0.5 block text-xs">
              <SameSpace show={offered ? 'none' : 'one'} options={[
                { key: 'one', text: t('sequentialNeedsTwo') },
                { key: 'none', text: '' },
              ]} />
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}

function SourceCard({
  source, position, level, keepsOlder, people, search, labels, dom, open, onOpen, onChange, onRemove, onMove, issue, drag,
}: {
  source: SourceDraft; position: number; level: LevelDraft; keepsOlder: boolean; people: People; search: SearchPeople;
  labels: ApprovalLevelLabels; dom: (id: string) => string; open: boolean; onOpen: (open: boolean) => void;
  onChange: (next: SourceDraft, focus?: string[]) => void; onRemove: () => void; onMove: (to: number) => void; issue: ReactNode; drag: DragHandlers;
}) {
  const t = useTranslations('leaveApprovalTemplates.level');
  const tPeople = useTranslations('leaveApprovalTemplates.people');
  const n = position + 1;
  const fixed = isFixedLevelKind(source.kind);
  const superior = superiorDepthOf(source.kind) !== null, older = isOlderSourceKind(source.kind);
  const title = superior ? labels.kindLabels.direct_manager : labels.kindLabels[source.kind];
  const levelName = (kind: LeaveLevelKind) => labels.superiorLevels[kind as keyof typeof labels.superiorLevels];
  // Said by a screen reader for the card and its buttons, so two Direct Superior cards can be told apart.
  const named = { position: n, source: superior ? levelName(source.kind) : title };
  const nameOf = (id: string) => { const person = people.byId.get(id); return person ? personLabel(person) : t('employeeUnavailable'); };
  const isLeft = (id: string) => people.byId.get(id)?.left === true;
  const count = source.employmentIds.length;
  const shown = source.employmentIds.slice(0, NAMES_SHOWN).map((id) => people.byId.get(id)?.name ?? t('employeeUnavailable')).join(', ');
  const names = count > NAMES_SHOWN ? t('namesAndMore', { names: shown, count: count - NAMES_SHOWN }) : shown;
  const ended = source.employmentIds.filter(isLeft);
  const usedLevels = usedSuperiorKinds(level, source.id), freeLevel = nextSuperiorKind(level, source.id);
  const inSource = new Map(level.sources.flatMap((s, i) => (s.id === source.id ? [] : s.employmentIds.map((id) => [id, i + 1] as const))));
  const olderId = dom(`${source.id}-older`);
  const issueId = [issue && dom(`${source.id}-issue`), older && olderId].filter(Boolean).join(' ') || undefined;
  const searchId = `${source.id}-search`;
  const personId = (id: string, part: 'up' | 'down' | 'remove') => `${source.id}-${id}-${part}`;
  const setPeople = (employmentIds: string[], focus?: string[]) => onChange({ ...source, employmentIds }, focus);
  const setType = (kind: LeaveLevelKind) => {
    const next = superiorDepthOf(kind) === null ? kind : freeLevel;
    // The list moves to another place in the card when it opens or closes the employee table, so it is focused again.
    if (next) onChange({ ...source, kind: next, employmentIds: isFixedLevelKind(next) ? source.employmentIds : [] }, [`${source.id}-type`]);
  };
  const type = (
    <div className="space-y-1 text-sm">
      <label className="block font-medium" htmlFor={dom(`${source.id}-type`)}>{t('sourceType')}</label>
      <select id={dom(`${source.id}-type`)} className={`${inputCls} min-h-11 max-sm:px-2`} value={superior ? 'direct_manager' : source.kind} onChange={(e) => setType(e.target.value as LeaveLevelKind)}>
        {SOURCE_TYPES.map((kind) => (
          <option key={kind} value={kind} disabled={superiorDepthOf(kind) !== null && freeLevel === null}>{labels.kindLabels[kind]}</option>
        ))}
        {/* Only while the source still is one: another choice takes it off the list. */}
        {older && <option value={source.kind}>{labels.kindLabels[source.kind]}</option>}
      </select>
    </div>
  );
  return (
    <li id={dom(source.id)} tabIndex={-1} aria-label={t('sourceName', { ...named, total: level.sources.length })}
      {...dropTarget(drag.overSource, () => drag.dropSource(position))}
      className="space-y-3 rounded-lg border border-border px-2 py-3 focus-visible:outline-none sm:p-3 focus-visible:ring-2 focus-visible:ring-ring">
      {/* Everything keeps to the first line, so the buttons stay where they are when the words beside them take more lines. */}
      <div className="flex flex-wrap items-start gap-x-2 gap-y-3">
        <DragHandle onStart={() => drag.source(source.id)} onEnd={drag.end} />
        <span aria-hidden="true" className="my-1.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{n}</span>
        <div className="min-w-0 flex-1 basis-40 py-0.5">
          <div className="flex flex-wrap items-center gap-x-2">
            <p className="text-sm font-semibold">{title}</p>
            {older && <Badge variant="warning" className="normal-case">{t('olderSource')}</Badge>}
          </div>
          {fixed && !open ? (
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <span className="min-w-0 break-words">{count === 0 ? t('noEmployees') : t('employeeCount', { count, names })}</span>
              {count > 0 && (
                <button type="button" className="-my-3 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4" aria-label={t('reviewEmployees', named)} onClick={() => onOpen(true)}>{t('review')}</button>
              )}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{fixed ? tPeople('selected', { count }) : superior ? levelName(source.kind) : labels.hints[source.kind]}</p>
          )}
        </div>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="outline" className={wordButton} id={dom(`${source.id}-up`)} disabled={position === 0} aria-label={t('moveSourceUp', named)} onClick={() => onMove(position - 1)}>{t('moveUp')}</Button>
          <Button type="button" variant="outline" className={wordButton} id={dom(`${source.id}-down`)} disabled={position === level.sources.length - 1} aria-label={t('moveSourceDown', named)} onClick={() => onMove(position + 1)}>{t('moveDown')}</Button>
          {/* The two words share one width, so Remove stays where it is. */}
          <Button type="button" variant="outline" className={wordButton} id={dom(`${source.id}-edit`)} aria-expanded={open} aria-describedby={issueId}
            aria-label={open ? t('doneSource', named) : t('editSource', named)} onClick={() => onOpen(!open)}><SameSpace center show={open ? 'done' : 'edit'} options={[{ key: 'edit', text: t('edit') }, { key: 'done', text: t('done') }]} /></Button>
          <Button type="button" variant="outline" className={wordButton} aria-label={t('removeSource', named)} onClick={onRemove}>{t('remove')}</Button>
        </span>
      </div>
      {older && (
        <p id={olderId} className={noteCls}>
          <strong className="font-semibold">{keepsOlder ? t('olderSourceWorks') : t('olderSourceReplace')}</strong> {keepsOlder ? t('olderSourceKeep') : t('olderSourceReplaceHow')}
        </p>
      )}
      {open && (
        // On a phone the fields take the card's whole width: a frame of their own would cut the words in the lists.
        <div className="space-y-3 border-t border-border pt-3 sm:rounded-lg sm:border sm:bg-muted/30 sm:p-3">
          {fixed ? (
            <>
              <EmployeeTable search={search} searchId={dom(searchId)} lead={type} describedBy={issueId} chosen={new Set(source.employmentIds)}
                blocked={(id) => (inSource.has(id) ? t('inOtherSource', { position: inSource.get(id)! }) : null)}
                onToggle={(person, on) => {
                  people.remember([person]);
                  setPeople(on ? [...source.employmentIds.filter((id) => id !== person.id), person.id] : source.employmentIds.filter((id) => id !== person.id));
                }} />
              <ChosenPeople ids={source.employmentIds} nameOf={nameOf} isLeft={isLeft} domId={(id, part) => dom(personId(id, part))}
                onRemove={(i) => {
                  const next = source.employmentIds.filter((_, x) => x !== i);
                  setPeople(next, next[i] ? [personId(next[i], 'remove')] : [searchId]);
                }}
                // The order they are asked in. It says nothing with Any One Approver; with Everyone Needs to Approve the
                // buttons stay whether or not the box is ticked, so a tick moves nothing.
                onMove={level.mode === 'all_required' ? (from, to) => {
                  const id = source.employmentIds[from];
                  setPeople(moveItem(source.employmentIds, from, to), to > from ? [personId(id, 'down'), personId(id, 'up')] : [personId(id, 'up'), personId(id, 'down')]);
                } : undefined} />
              <p className="text-xs text-muted-foreground">{labels.hints[source.kind]}</p>
            </>
          ) : (
            <div className="grid items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {type}
              {superior && (
                <>
                  <div className="space-y-1 text-sm">
                    <label className="block font-medium" htmlFor={dom(`${source.id}-superior`)}>{t('superiorLevel')}</label>
                    <select id={dom(`${source.id}-superior`)} className={`${inputCls} min-h-11 max-sm:px-2`} value={source.kind} aria-describedby={dom(`${source.id}-superior-help`)}
                      onChange={(e) => onChange({ ...source, kind: e.target.value as LeaveLevelKind })}>
                      {SUPERIOR_LEVEL_KINDS.map((kind) => <option key={kind} value={kind} disabled={usedLevels.has(kind)}>{levelName(kind)}</option>)}
                    </select>
                  </div>
                  <p id={dom(`${source.id}-superior-help`)} className="text-sm text-muted-foreground md:col-span-2 2xl:col-span-1 2xl:pt-6">{t('superiorHelp')}</p>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {/* While employees are ticked the line keeps its place, so the first tick moves nothing. */}
      {issue ?? (fixed && open ? <p aria-hidden="true" data-keep={t('issueIncomplete')} className="invisible text-sm font-medium before:content-[attr(data-keep)]" /> : null)}
      {ended.length > 0 && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          {t('leftWarning', { names: ended.map(nameOf).join(', ') })}
        </p>
      )}
    </li>
  );
}
