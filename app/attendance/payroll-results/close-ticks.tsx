'use client';

/**
 * Board 77cc26d7, step 2 — which employees of the list are chosen for closing or unlocking: the boxes of the table, the line above it and the
 * main button. They share the ticks through <AttendanceClosing> (./closing.tsx), which stands around the list and owns the windows; nothing
 * here starts anything.
 */
import {createContext, useContext} from 'react';
import {useTranslations} from 'next-intl';
import {Button, btnGhost} from '@/components/ui';
import type {ClosePeriod} from '@/lib/attendance-close';
import type {AttendancePaySearch} from './filters';

export type AttendanceClosingScope = {
  /** The filters as the address says them, without the page. Another list, other ticks. */
  search: AttendancePaySearch;
  /** The employees of the list on all its pages; null while the page could not tell them. */
  total: {count: number; capped: boolean} | null;
  period: ClosePeriod;
  /** Whether the reader may close or unlock at a company of the list, and the other companies of the list, by name, where they may not close. */
  mayClose: boolean; mayUnlock: boolean; notIncluded: readonly string[];
};
export type Ticks = ReadonlyMap<string, string>;
export type Closing = {scope: AttendanceClosingScope; ticks: Ticks; tick: (rows: readonly {id: string; name: string}[], on: boolean) => void; clear: () => void; open: (what: 'close' | 'unlock') => void; version: number};
export const NO_TICKS: Ticks = new Map();
export const ClosingContext = createContext<Closing | null>(null);
/** Goes up when something was closed or unlocked here, for what is read after the page. */
export const useClosingVersion = () => useContext(ClosingContext)?.version ?? 0;
function useClosing(): Closing {
  const closing = useContext(ClosingContext);
  if (!closing) throw new Error('The closing controls must be inside <AttendanceClosing>');
  return closing;
}

/** The main button of the list. Without ticks it is about everybody on the list. */
export function CloseAttendanceButton() {
  const t = useTranslations('attendance.closing'), {scope, open} = useClosing();
  return scope.mayClose ? <Button type="button" size="sm" aria-haspopup="dialog" onClick={() => open('close')}>{t('button.close')}</Button> : null;
}

/** The line above the table: what the ticks are for, then how many there are. It has its height from the start. */
export function CloseTicksBar() {
  const t = useTranslations('attendance.closing'), {scope, ticks, clear, open} = useClosing(), count = ticks.size, off = count ? '' : 'invisible';
  if (!scope.mayClose && !scope.mayUnlock) return null;
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-1.5 text-sm" data-close-ticks={count}>
      <p role="status" className="mr-auto text-muted-foreground">{count ? t('ticks.count', {count}) : t(scope.mayClose && scope.mayUnlock ? 'ticks.hint' : scope.mayClose ? 'ticks.hintClose' : 'ticks.hintUnlock')}</p>
      <button type="button" disabled={!count} onClick={clear} className={`text-primary hover:underline ${off}`}>{t('ticks.clear')}</button>
      {scope.mayUnlock && <button type="button" disabled={!count} aria-haspopup="dialog" onClick={() => open('unlock')} className={`${btnGhost} h-8 ${off}`}>{t('button.unlock')}</button>}
    </div>
  );
}

const box = 'size-4 accent-primary align-middle', around = '-m-2 inline-flex cursor-pointer p-2';
export function CloseTick({id, name}: {id: string; name: string}) {
  const t = useTranslations('attendance.closing'), {ticks, tick} = useClosing();
  return <label className={around}><input type="checkbox" className={box} checked={ticks.has(id)} onChange={(event) => tick([{id, name}], event.target.checked)} aria-label={t('ticks.one', {name})} /></label>;
}
/** Everybody on this page that can be ticked. */
export function CloseTickPage({rows}: {rows: readonly {id: string; name: string}[]}) {
  const t = useTranslations('attendance.closing'), {ticks, tick} = useClosing(), on = rows.filter((row) => ticks.has(row.id)).length;
  return <label className={around}><input type="checkbox" className={box} disabled={!rows.length} checked={rows.length > 0 && on === rows.length} ref={(element) => {if (element) element.indeterminate = on > 0 && on < rows.length;}} onChange={(event) => tick(rows, event.target.checked)} aria-label={t('ticks.page')} /></label>;
}
