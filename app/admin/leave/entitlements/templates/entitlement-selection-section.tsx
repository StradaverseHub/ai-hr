'use client';

/**
 * 45febbb2 — EMPLOYEE SELECTION in the drawer of an entitlement table, the same for a table that is edited and one that is created: who is
 * chosen (`SelectionChoice`), and under it how many, for everybody at once, and by name when HR asks (`SelectionPreview`). What it holds
 * and reads is in ./entitlement-selection-state.ts.
 *
 * TWO PARTS, because the first is the card the one Save posts and the second can be a thousand rows long: a reason the server gives stands
 * between them, where HR reads it. Everything in the second that changes the choice belongs to that card (`formId`), so it counts as HR's
 * change.
 *
 * IT HOLDS STILL (test/entitlement-selection-panel-4a310717.browser.test.tsx). Every block above the names has its height from the start:
 * a long sentence or message scrolls inside its own box, words that change share one space, and a number keeps its last value, dimmed, until
 * the next one is read. What opens (More filters, the preview) opens when HR presses it. The names are last and have no scroll area of
 * their own.
 */
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { selectionBtn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { inputCls } from '@/components/ui';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SameSpace } from '@/components/ui/same-space';
import { formatDmy } from '@/lib/date-display';
import { narrows } from '@/lib/entitlement-employee-choice';
import { cn } from '@/lib/utils';
import type { SelectionTableRef, SelectionView } from '@/packs/leave/service';
import { CopySelection } from './entitlement-selection-copy';
import { KeptLimits, SelectionSentence } from './entitlement-selection-sentence';
import { FIRST_FILTERS, type EmployeeSelection, type SelectionRow } from './entitlement-selection-state';

const FIGURES = ['chosen', 'inOther', 'joining', 'leaving', 'noTable'] as const satisfies readonly SelectionView[];
/** One choice in the filter list for every stored value the list no longer offers, so HR can take them off. */
const LEFT = '__left__';
const linkBtn = 'text-primary underline underline-offset-2';
const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;
/** Enter in here changes nothing and saves nothing: a search is live, and a tick is set with the space bar. */
const noEnter = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
};

/** A stored value the page has no name for: archived, or another company of the group for an administrator of some. */
function useLeftWords(selection: EmployeeSelection) {
  const t = useTranslations('admin.entitlementSelection');
  const some = selection.check?.someCompaniesOnly;
  return (axis: string, count: number) => (axis === 'companyIds' && some ? t('panel.otherCompanies') : t('panel.noLongerInUse', { count }));
}

/** Who is chosen, in words, with what a group is limited by besides the filters and who is left out of it. */
export function ChosenInWords({ selection, limitFields }: { selection: EmployeeSelection; limitFields: SelectionFilterField[] }) {
  const { mode, kept } = selection;
  const except = useExcept(selection);
  return (
    <>
      <ChoiceSentence selection={selection} />
      {mode === 'criteria' && narrows(kept) ? <> <KeptLimits kept={kept} fields={limitFields} /></> : null}
      {except ? <> {except}</> : null}
    </>
  );
}

function ChoiceSentence({ selection }: { selection: EmployeeSelection }) {
  const { mode, groupFilters, everyone, kept, counts, filterFields, table } = selection;
  const leftWords = useLeftWords(selection);
  return (
    <SelectionSentence
      choice={mode === 'criteria' ? { mode, criteria: groupFilters, everyone, limited: narrows(kept) } : { mode, count: counts?.chosen ?? null }}
      tableName={table.name}
      fields={filterFields}
      leftWords={leftWords}
    />
  );
}

/** 1472380d — "Except 5 employees taken out by HR.": a limit of the group by name, kept by every save until HR ticks them again. */
function useExcept({ mode, check }: EmployeeSelection): ReactNode {
  const t = useTranslations('admin.entitlementSelection');
  const out = mode === 'criteria' ? check?.takenOut : undefined;
  if (!out) return null;
  return (
    <>
      {out.staying > 0 ? t('panel.except', { count: out.staying }) : null}
      {out.staying > 0 && out.puttingBack > 0 ? ' ' : null}
      {out.puttingBack > 0 ? t('panel.puttingBack', { count: out.puttingBack }) : null}
    </>
  );
}

/**
 * Who is chosen: by group or by name, the filters, and the choice in one sentence. `counts`: from which day a change counts (D5), for a
 * table that is there already. `message`: in the place of what the figures warn about, for a table that is being created.
 */
export function SelectionChoice({ selection, limitFields, leaveTypeId, legacyRules = 0, countsFrom, message }: {
  selection: EmployeeSelection;
  /** The limits the filters do not offer but a saved group may have, to say them in words. */
  limitFields: SelectionFilterField[];
  /** The leave type of a table that is being created, which no stored table can tell. */
  leaveTypeId?: string;
  /** More than one rule in force on this table (a legacy shape the save collapses to one). */
  legacyRules?: number;
  countsFrom?: ReactNode;
  message?: ReactNode;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const id = useId();
  const { table, filterFields, mode, filters, kept, moreOpen, ticks, view } = selection;
  const leftWords = useLeftWords(selection);
  const except = useExcept(selection);
  const first = FIRST_FILTERS.flatMap((name) => filterFields.filter((f) => f.name === name));
  const others = filterFields.filter((f) => !FIRST_FILTERS.includes(f.name));
  const picker = (f: SelectionFilterField, align: 'start' | 'end') => {
    const values = filters[f.name] ?? [];
    const known = new Set(f.options.map((o) => o.value));
    const left = values.filter((v) => !known.has(v));
    return (
      <MultiSelectPopover
        key={f.name}
        label={f.label}
        allLabel={t('filterAll')}
        options={[...f.options.map((o) => ({ id: o.value, name: o.label })), ...(left.length ? [{ id: LEFT, name: leftWords(f.name, left.length) }] : [])]}
        selected={new Set([...values.filter((v) => known.has(v)), ...(left.length ? [LEFT] : [])])}
        onChange={(next) => selection.setFilter(f.name, [...[...next].filter((v) => v !== LEFT), ...(next.has(LEFT) ? left : [])])}
        searchPlaceholder={t('filterSearchPlaceholder')}
        selectAllLabel={t('filterSelectAll')}
        clearAllLabel={t('filterClearAll')}
        selectedCount={() => t('filterSelectedCount', { count: values.length })}
        nameWhenOne
        align={align}
        triggerClassName="w-full"
        listClassName="report-scroll"
      />
    );
  };
  const seesOut = selection.preview && view === 'takenOut';
  const putsBack = ticks.putBack.length > 0;
  return (
    <div className="space-y-4" onKeyDown={noEnter} data-testid="entitlement-selection-choice">
      {legacyRules > 1 ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('legacyRulesNote', { count: legacyRules })}</p> : null}

      <div className="space-y-2" data-block="mode">
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <h4 id={`${id}-how`} className="text-sm font-medium">
            {t('panel.how')}
          </h4>
          <CopySelection templateLineageId={table.lineageId} leaveTypeId={leaveTypeId} onCopy={selection.copyFrom} />
        </div>
        <div role="radiogroup" aria-labelledby={`${id}-how`} className="grid gap-3 sm:grid-cols-2">
          {(['criteria', 'named'] as const).map((m) => (
            <label key={m} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm', mode === m ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50')}>
              <input type="radio" className="mt-0.5" name="mode" value={m} checked={mode === m} onChange={() => selection.switchMode(m)} />
              <span>
                <span className="font-semibold">{m === 'criteria' ? t('panel.byGroup') : t('panel.byName')}</span>
                <span className="block text-xs text-muted-foreground">{m === 'criteria' ? t('panel.byGroupHint') : t('panel.byNameHint')}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3" data-block="filters">
          {first.map((f, i) => picker(f, i === first.length - 1 ? 'end' : 'start'))}
        </div>
        <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm" data-block="everyone">
          {/* `data-disclosure`: Escape on it closes the drawer, as it does everywhere but in an open list. */}
          <button
            type="button"
            data-disclosure=""
            aria-expanded={moreOpen}
            aria-controls={`${id}-more`}
            className="text-primary underline underline-offset-4 hover:no-underline"
            onClick={() => selection.setMoreOpen((o) => !o)}
          >
            {t('panel.moreFilters', { count: others.length })}
          </button>
          <span className="contents sm:[&>span]:justify-items-end">
            <SameSpace
              show={mode}
              options={[
                {
                  key: 'criteria',
                  text: (
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={selection.everyone} disabled={mode !== 'criteria' || narrows(kept)} onChange={(e) => selection.tickEveryone(e.target.checked)} />
                      {t('panel.allActive')}
                    </label>
                  ),
                },
                { key: 'named', text: <span className="text-muted-foreground">{t('panel.filtersNarrow')}</span> },
              ]}
            />
          </span>
        </div>
        <div id={`${id}-more`} hidden={!moreOpen} className={cn('gap-3 sm:grid-cols-3', moreOpen && 'grid')} data-block="more-filters">
          {moreOpen ? others.map((f, i) => picker(f, i % 3 === 2 ? 'end' : 'start')) : null}
        </div>
      </div>

      <div className="flex h-[8.25rem] flex-col gap-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm sm:h-[6.25rem]" data-block="sentence" data-testid="entitlement-selection-sentence">
        <p className="min-h-0 flex-1 overflow-y-auto leading-5 [overflow-wrap:anywhere]">
          <ChoiceSentence selection={selection} />
        </p>
        <div className="h-12 shrink-0 overflow-y-auto text-xs leading-4 text-muted-foreground sm:h-8">
          {except ? (
            <p data-testid="entitlement-selection-except">
              <span className="font-medium text-foreground">{except}</span>{' '}
              <button type="button" className={linkBtn} aria-pressed={seesOut} onClick={() => (seesOut ? selection.setFigure(null) : selection.see('takenOut'))}>
                {t(seesOut ? 'panel.hideTakenOut' : 'panel.seeTakenOut')}
              </button>{' '}
              <button type="button" className={linkBtn} onClick={() => selection.putAllBack(!putsBack)}>
                {t(putsBack ? 'panel.keepOut' : 'panel.putAllBack')}
              </button>
            </p>
          ) : null}
          {mode === 'criteria' && narrows(kept) ? (
            <KeptLimits kept={kept} fields={limitFields} onRemove={selection.removeLimit} />
          ) : (
            t(mode === 'criteria' ? 'panel.joinersAdded' : selection.emptied ? 'panel.deselected' : 'panel.joinersNotAdded')
          )}
        </div>
      </div>

      {countsFrom ? (
        <p className="min-h-8 text-xs leading-4 text-muted-foreground sm:min-h-4" data-block="counts-from" data-testid="entitlement-selection-counts-from">
          {countsFrom}
        </p>
      ) : null}
      {message ?? <Warnings selection={selection} />}
    </div>
  );
}

/** What HR has to know without opening the preview: a failed read, employees in two tables, employees left without one. */
function Warnings({ selection }: { selection: EmployeeSelection }) {
  const t = useTranslations('admin.entitlementSelection');
  const { failed, note, check, mode, see } = selection;
  const names = (view: SelectionView) => (
    <button type="button" className={cn(linkBtn, 'font-medium')} onClick={() => see(view)} data-testid={`entitlement-selection-see-${view}`}>
      {t('panel.seeTakenOut')}
    </button>
  );
  const said: ReactNode[] = [];
  if (failed) {
    said.push(
      <p key="failed" role="alert" className="text-destructive">
        {failed}{' '}
        <button type="button" className="font-medium underline underline-offset-2" onClick={selection.retry}>
          {t('panel.tryAgain')}
        </button>
      </p>,
    );
  } else {
    if (note) said.push(<p key="note" role="alert" className="text-destructive">{note}</p>);
    if (check && check.inOther.employees > 0) {
      const { employees: count, tables } = check.inOther;
      said.push(
        <p key="two" className="text-destructive">
          {tables.length === 1
            ? t.rich('panel.conflictOne', { count, table: tables[0]!.name, b: bold })
            : t.rich('panel.conflictMany', { count, tables: tables.map((x) => `${x.name} (${x.employees})`).join(', '), b: bold })}{' '}
          {mode === 'criteria' ? t('panel.conflictGroup') : t('panel.conflictNamed')} {names('inOther')}{' '}
          {tables.slice(0, 3).map((x) => (
            <span key={x.lineageId} className="ml-2 inline-block">
              <TableLink table={x} words={t('panel.openTable', { table: x.name })} />
            </span>
          ))}
        </p>,
      );
    }
    if (check && check.withoutTable.joining > 0) {
      said.push(
        <p key="losing" className="text-amber-800 dark:text-amber-300">
          {t.rich('panel.willLose', { count: check.withoutTable.joining, b: bold })} {names('losing')}
        </p>,
      );
    }
    if (check?.later) {
      said.push(
        <p key="later" className="text-amber-800 dark:text-amber-300">
          {t.rich('panel.later', { table: check.later.name, date: formatDmy(check.later.startsOn), count: check.later.employees, b: bold })}
        </p>,
      );
    }
    if (said.length === 0 && check?.someCompaniesOnly) said.push(<p key="scope" className="text-muted-foreground">{t('panel.scope')}</p>);
  }
  return (
    <div aria-live="polite" className="h-30 space-y-1 overflow-y-auto text-sm leading-5 [overflow-wrap:anywhere] sm:h-11" data-block="message" data-testid="entitlement-selection-message">
      {said}
    </div>
  );
}

/** Another table of this leave type, in the same drawer: the address opens it, and asks first about what is not saved. */
function TableLink({ table, words }: { table: SelectionTableRef; words: string }) {
  const t = useTranslations('admin.entitlementSelection');
  return (
    <a href={`#select-${table.lineageId}`} aria-label={t('panel.openTable', { table: table.name })} className={linkBtn}>
      {words}
    </a>
  );
}

/** How many are chosen, Select All and Deselect All, and the names once HR asks for them. `formId`: the card the choice is posted with. */
export function SelectionPreview({ selection, formId }: { selection: EmployeeSelection; formId?: string }) {
  const t = useTranslations('admin.entitlementSelection');
  const id = useId();
  const { counts, known, preview, asked, finding, tickAll } = selection;
  const bar = useRef<HTMLDivElement>(null);
  const seen = useRef(asked);
  useEffect(() => {
    if (seen.current === asked) return;
    seen.current = asked;
    bar.current?.scrollIntoView?.({ block: 'start' });
  }, [asked]);
  const all = (words: (count: number) => string, count: number, to: boolean) => (
    <button
      type="button"
      form={formId}
      className={cn(selectionBtn, 'justify-center bg-popover tabular-nums pointer-coarse:min-h-11')}
      disabled={!known.found || count === 0 || finding}
      onClick={() => tickAll(to)}
      data-testid={`entitlement-selection-${to ? 'select' : 'deselect'}-all`}
    >
      {/* As wide as it is for many employees, so the next number moves nothing. */}
      <SameSpace
        center
        show="now"
        options={[
          { key: 'now', text: words(count) },
          { key: 'room', text: words(99_999) },
        ]}
      />
    </button>
  );
  const selected = (count: number) => t.rich('panel.selected', { count, b: (chunks) => <b className="text-base font-semibold">{chunks}</b> });
  return (
    <div className="space-y-4" onKeyDown={noEnter}>
      <div
        ref={bar}
        className={cn('z-10 -my-2 flex flex-wrap items-center gap-2 bg-popover py-2', preview && '[@media(min-height:36rem)]:sticky [@media(min-height:36rem)]:-top-4')}
        data-block="selected"
        data-testid="entitlement-selection-bar"
      >
        {/* As long and as high as it is for many employees, so the number moves nothing when it comes or changes. */}
        <p aria-live="polite" className="grid w-full text-sm tabular-nums sm:w-auto sm:flex-1">
          <span aria-hidden className="invisible col-start-1 row-start-1">{selected(99_999)}</span>
          <span className={cn('col-start-1 row-start-1 flex items-center', !known.chosen && 'opacity-50')} data-testid="entitlement-selection-selected">
            <span>{counts ? selected(counts.chosen) : t('panel.off.checking')}</span>
          </span>
        </p>
        {all((count) => t('panel.selectAll', { count }), counts?.selectable ?? 0, true)}
        {all((count) => t('panel.deselectAll', { count }), selection.mode === 'criteria' && selection.table.isDefault ? 0 : (counts?.selected ?? 0), false)}
        <button
          type="button"
          data-disclosure=""
          aria-expanded={preview}
          aria-controls={`${id}-names`}
          className={cn(selectionBtn, 'w-full justify-center border-primary bg-popover font-medium text-primary sm:w-auto pointer-coarse:min-h-11')}
          onClick={() => (preview ? selection.closePreview() : selection.see(null))}
          data-testid="entitlement-selection-preview"
        >
          <SameSpace
            center
            show={preview ? 'close' : 'open'}
            options={[
              { key: 'open', text: t('panel.preview') },
              { key: 'close', text: t('panel.closePreview') },
            ]}
          />
        </button>
      </div>
      <div id={`${id}-names`} hidden={!preview}>
        {preview ? <Names selection={selection} formId={formId} /> : null}
      </div>
    </div>
  );
}

function Names({ selection, formId }: { selection: EmployeeSelection; formId?: string }) {
  const t = useTranslations('admin.entitlementSelection');
  const { table, isNew, mode, check, current, failed, view, figure, setFigure, search, rows, more, matching, waitingRows } = selection;
  const figures: Record<(typeof FIGURES)[number], number | undefined> = {
    chosen: check?.chosen,
    inOther: check?.inOther.employees,
    joining: check?.joining,
    leaving: check?.leaving.employees,
    noTable: check?.withoutTable.after,
  };
  const viewName: Record<SelectionView, string> = {
    matching: t('panel.allMatching'),
    group: t('panel.allMatching'),
    chosen: t('panel.figure.chosen'),
    inOther: t('panel.figure.inOther'),
    joining: t('panel.figure.joining'),
    leaving: t('panel.figure.leaving'),
    noTable: t('panel.figure.noTable'),
    losing: t('panel.losing'),
    takenOut: t('panel.takenOut'),
  };
  const isFigure = figure !== null && figure !== 'losing';
  return (
    <div className="space-y-3" data-testid="entitlement-selection-names">
      <div className="space-y-2" data-block="figures">
        <div className="flex min-h-5 flex-wrap items-baseline justify-between gap-x-4">
          <h4 className="text-sm font-medium">{t('panel.check')}</h4>
          <span className="text-xs text-muted-foreground sm:[&>span]:justify-items-end">
            <SameSpace
              show={isFigure ? 'again' : 'pick'}
              options={[
                { key: 'pick', text: t('panel.pickFigure') },
                { key: 'again', text: t('panel.pickAgain') },
              ]}
            />
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-busy={!current && !failed}>
          {FIGURES.map((name) => {
            const some = name === 'inOther' && (figures.inOther ?? 0) > 0;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={view === name}
                onClick={() => setFigure(view === name ? null : name)}
                data-testid={`selection-figure-${name}`}
                className={cn(
                  'h-20 overflow-hidden rounded-md border px-3 py-2 text-left',
                  some && !isNew
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300'
                    : some
                      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100'
                      : 'border-border hover:bg-muted/50',
                  view === name && 'ring-2 ring-foreground/70',
                )}
              >
                <span className={cn('block text-2xl font-semibold leading-7 tabular-nums', !current && 'opacity-50')}>{figures[name] ?? '–'}</span>
                <span className={cn('line-clamp-2 text-xs leading-4', !some && 'text-muted-foreground')}>{viewName[name]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center" data-block="list-heading">
        <p className="line-clamp-2 h-10 text-sm leading-5" data-testid="entitlement-selection-list-heading">
          <b className="font-semibold">{viewName[view]}</b>{' '}
          <span className={cn('text-muted-foreground', waitingRows && 'opacity-50')}>
            {matching === null ? '' : check?.someCompaniesOnly ? t('panel.employeesManaged', { count: matching }) : t('panel.employees', { count: matching })}
            {view === 'leaving' && check?.leaving.employees && search === ''
              ? `: ${check.leaving.to.map((x) => t('panel.leavingTo', { count: x.employees, table: x.table?.name ?? t('panel.noTable') })).join(', ')}`
              : ''}
          </span>
        </p>
        <input className={inputCls} value={search} aria-label={t('searchPlaceholder')} placeholder={t('searchPlaceholder')} onChange={(e) => selection.searchFor(e.target.value)} />
      </div>
      <p className="min-h-8 text-xs leading-4 text-muted-foreground sm:min-h-4" data-block="list-note" data-testid="entitlement-selection-list-note">
        {mode === 'criteria' ? t(table.isDefault ? 'errorDefaultKeepsAll' : 'panel.groupNote') : t(isNew ? 'panel.draft.note' : 'panel.greyNote')}
      </p>

      <div className="min-h-[22rem]" data-block="list" aria-busy={waitingRows}>
        <div className="overflow-hidden rounded-md border border-border">
          <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]" data-wrap-headings="">
            <thead className="bg-muted text-left text-xs text-muted-foreground [overflow-wrap:normal]">
              <tr>
                <th className="w-11 p-2"><span className="sr-only">{t('overlap.colTick')}</span></th>
                <th className="w-[34%] p-2 font-medium sm:w-[28%]">{t('colEmployee')}</th>
                <th className="hidden p-2 font-medium sm:table-cell">{t('colCompany')}</th>
                <th className="hidden w-[15%] p-2 font-medium sm:table-cell">{t('colJobGrade')}</th>
                <th className="px-1.5 py-2 font-medium sm:px-2">{check?.startsLater ? t('panel.colOn', { date: formatDmy(check.asOf) }) : t('panel.colToday')}</th>
                <th className="px-1.5 py-2 font-medium sm:px-2">{t('panel.colAfter')}</th>
              </tr>
            </thead>
            <tbody className={cn(waitingRows && 'opacity-60')}>
              {rows.map((r) => (
                <Name key={r.employmentId} row={r} selection={selection} formId={formId} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">{failed ?? t(waitingRows ? 'loading' : 'noMatches')}</p>
          ) : null}
        </div>
        {rows.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-2">
            {more ? (
              <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} disabled={waitingRows} onClick={selection.loadMore} data-testid="entitlement-selection-more">
                {t('loadMore')}
              </button>
            ) : null}
            <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} onClick={selection.closePreview}>
              {t('panel.closePreview')}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Name({ row: r, selection, formId }: { row: SelectionRow; selection: EmployeeSelection; formId?: string }) {
  const t = useTranslations('admin.entitlementSelection');
  const id = useId();
  const { table, isNew, mode, check, ticks, canTick, tick, putBack } = selection;
  const can = canTick(r);
  /** Another table has them, so they cannot be ticked here. */
  const taken = mode === 'named' && !can;
  const out = r.takenOut;
  const outLater = out !== undefined && check !== null && out.from > check.asOf;
  const back = ticks.putBack !== 'all' && ticks.putBack.includes(r.employmentId);
  return (
    <tr className={cn('border-t border-border/50 align-top', r.selected && 'bg-primary/5', taken && 'bg-muted/40 text-muted-foreground')} data-taken={taken || undefined} data-selected={r.selected || undefined}>
      <td className="p-0">
        {/* The whole corner is the tick, for a finger as well. */}
        <label className={cn('flex min-h-9 justify-center p-2 pt-2.5 pointer-coarse:min-h-11 pointer-coarse:pt-3.5', can && 'cursor-pointer')}>
          <input id={id} form={formId} type="checkbox" aria-label={t('tickRow', { name: r.name })} checked={r.selected} disabled={!can} onChange={(e) => tick(r, e.target.checked)} />
        </label>
      </td>
      <td className="p-2">
        <label htmlFor={id} className={cn('block', can && 'cursor-pointer')}>
          {r.name}
          <span className="block text-xs text-muted-foreground">{r.employeeCode ?? ''}</span>
          <span className="block text-xs text-muted-foreground sm:hidden">{[r.company, r.jobGrade].filter(Boolean).join(' · ')}</span>
        </label>
      </td>
      <td className="hidden p-2 sm:table-cell">{r.company}</td>
      <td className="hidden p-2 sm:table-cell">{r.jobGrade ?? ''}</td>
      {/* On a phone the names of tables are smaller, so an ordinary word is not cut. */}
      <td className="px-1.5 py-2 text-xs sm:p-2 sm:text-sm">
        {r.tableNow?.name ?? <span className="text-muted-foreground">{t('panel.noTable')}</span>}
        {taken && r.other ? (
          <> <TableLink table={r.other} words={r.other.lineageId === r.tableNow?.lineageId ? t('panel.open') : t('panel.openTable', { table: r.other.name })} /></>
        ) : null}
      </td>
      <td className="px-1.5 py-2 text-xs sm:p-2 sm:text-sm">
        <After row={r} table={table} settling={isNew} />
        {out && ticks.putBack !== 'all' && (outLater || !r.inGroup) ? (
          <span className="block text-xs">
            {outLater ? <>{t('panel.outFrom', { date: formatDmy(out.from) })} </> : null}
            <button type="button" form={formId} className={linkBtn} aria-label={t(back ? 'panel.keepOutName' : 'panel.putBackName', { name: r.name })} onClick={() => putBack(r.employmentId, !back)}>
              {t(back ? 'panel.keepOut' : 'panel.putBack')}
            </button>
          </span>
        ) : null}
      </td>
    </tr>
  );
}

/** An employee's table after the save, in the colour of what happens to them. `settling`: HR chooses one of two tables later. */
function After({ row, table, settling }: { row: SelectionRow; table: SelectionTableRef; settling: boolean }) {
  const t = useTranslations('admin.entitlementSelection');
  if (row.unread) return <span className="text-muted-foreground">…</span>;
  if (row.selected && row.other) return <span className={cn('font-medium', settling ? 'text-amber-800 dark:text-amber-300' : 'text-destructive')}>{t('panel.inTwo')}</span>;
  if (!row.tableAfter) return <span className={row.tableNow ? 'font-medium text-destructive' : 'text-muted-foreground'}>{t('panel.noTable')}</span>;
  const mine = row.tableAfter.lineageId === table.lineageId;
  // A table that is being created is called what HR calls it by now.
  return <span className={mine && row.tableNow?.lineageId !== table.lineageId ? 'font-medium text-emerald-700 dark:text-emerald-400' : undefined}>{mine ? table.name : row.tableAfter.name}</span>;
}
