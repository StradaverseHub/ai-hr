'use client';

/**
 * Board 77cc26d7, step 2 — closing and unlocking from the list: the ticked employees, the two buttons and their windows.
 *
 * One provider goes around the list, so that the tick boxes inside the table (drawn on the server) and the buttons share the ticks. Ticks
 * stay while HR turns the pages of one list, and are gone with another filter: nobody is closed who is no longer on the list. The services
 * check every employee, company and date again.
 */
import {useCallback, useId, useState, type ReactNode} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {useFormatter, useTranslations} from 'next-intl';
import {AttendanceUnlock} from '@/components/attendance-unlock';
import {ModalDialog} from '@/components/ui/modal-dialog';
import {CLOSE_RANGE_MAX_DAYS} from '@/lib/attendance-close';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {formatDmy} from '@/lib/date-display';
import {ClosingContext, NO_TICKS, type AttendanceClosingScope, type Ticks} from './close-ticks';
import {CloseWindow, type CloseWork} from './close-window';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function AttendanceClosing({scope, children}: {scope: AttendanceClosingScope; children: ReactNode}) {
  const t = useTranslations('attendance.closing'), format = useFormatter(), router = useRouter(), titleId = useId(), unlockId = useId();
  const listKey = JSON.stringify(scope.search), [picked, setPicked] = useState<{key: string; ticks: Ticks}>({key: listKey, ticks: NO_TICKS}), ticks = picked.key === listKey ? picked.ticks : NO_TICKS;
  const [work, setWork] = useState<CloseWork | null>(null), [unlocking, setUnlocking] = useState<readonly {id: string; name: string}[] | null>(null), [opener, setOpener] = useState<Element | null>(null), [version, setVersion] = useState(0);
  // The bell leads here with the check or the closing it tells about in the address: its window opens, also when this page was open already.
  const address = useSearchParams(), kind = (['check', 'close'] as const).find((one) => UUID.test(address.get(one) ?? '')) ?? null, named = kind && address.get(kind), [opened, setOpened] = useState<string | null>(null);
  if (named !== opened) {
    setOpened(named);
    if (named) setWork(kind === 'check' ? {key: named, check: named} : {key: named, close: named});
  }

  const tick = useCallback((rows: readonly {id: string; name: string}[], on: boolean) => setPicked((was) => {
    const now = new Map(was.key === listKey ? was.ticks : NO_TICKS);
    for (const {id, name} of rows) if (on) now.set(id, name); else now.delete(id);
    return {key: listKey, ticks: now};
  }), [listKey]);
  const clear = useCallback(() => setPicked({key: listKey, ticks: NO_TICKS}), [listKey]);
  const changed = useCallback(() => {setVersion((was) => was + 1); setPicked({key: '', ticks: NO_TICKS}); redrawPageKeepingFrame(router);}, [router]);

  const {period} = scope, count = ticks.size;
  const problem = 'problem' in period ? period.problem === 'companies_differ' ? t('window.problem.companies_differ') : period.problem === 'not_over' ? t('window.problem.not_over', {from: formatDmy(period.from)})
    : t('window.problem.too_long', {from: formatDmy(period.from), to: formatDmy(period.to), days: period.days, max: CLOSE_RANGE_MAX_DAYS}) : null;
  const people = <>
    <p>{count ? t('window.people.ticked', {count}) : scope.total ? t('window.people.list', {count: `${format.number(scope.total.count)}${scope.total.capped ? '+' : ''}`}) : ''}</p>
    {scope.notIncluded.length > 0 && <p>{t('window.people.notIncluded', {companies: format.list(scope.notIncluded)})}</p>}
  </>;
  const open = (what: 'close' | 'unlock') => {
    setOpener(document.activeElement);
    if (what === 'unlock') {setUnlocking([...ticks].map(([id, name]) => ({id, name}))); return;}
    const key = crypto.randomUUID();
    setWork('problem' in period ? {key, problem} : {key, start: {search: scope.search, from: period.from, to: period.to, employmentIds: count ? [...ticks.keys()] : null, people}});
  };
  const leave = useCallback(() => {
    setWork(null);
    // The address of the bell names the window: without it a reload does not open it again.
    const url = new URL(window.location.href);
    if (!url.searchParams.has('check') && !url.searchParams.has('close')) return;
    url.searchParams.delete('check'); url.searchParams.delete('close');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const range = 'from' in period && 'to' in period ? {from: period.from, to: period.to} : null;

  return (
    <ClosingContext.Provider value={{scope, ticks, tick, clear, open, version}}>
      {children}
      <ModalDialog open={!!work} opener={opener} onCancel={leave} labelledBy={titleId} className="max-w-2xl" data-close-attendance="">
        {work && <CloseWindow key={work.key} work={work} titleId={titleId} leave={leave} changed={changed} />}
      </ModalDialog>
      <ModalDialog open={!!unlocking} opener={opener} onCancel={() => setUnlocking(null)} labelledBy={unlockId} className="max-w-lg" data-unlock-attendance="">
        {unlocking && <div className="max-h-[92dvh] overflow-y-auto p-5">
          <h2 id={unlockId} className="text-base font-semibold">{t('button.unlock')}</h2>
          <AttendanceUnlock people={unlocking} range={range} leave={() => setUnlocking(null)} changed={changed} />
        </div>}
      </ModalDialog>
    </ClosingContext.Provider>
  );
}
