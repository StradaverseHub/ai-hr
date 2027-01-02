'use client';

/**
 * Board 77cc26d7, step 2 — the Close Attendance window: the check, its result, the closing and what it did.
 *
 * Opening it starts the check, which changes nothing. HR sees how many employees are ready and who has something open, can accept a missing
 * clock in or clock out with a remark, and only then closes. Both run in the background: the window may be left while attendance is being
 * closed, and the bell tells when it has ended. A check that nobody waits for any more is stopped.
 *
 * The window keeps one size from the first moment, and the five lines of the result are there before the numbers are. On a desktop it is high
 * enough for the whole result with its sentences.
 */
import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {useFormatter, useTranslations} from 'next-intl';
import {btnGhost, btnPrimary, ErrorBanner, inputCls} from '@/components/ui';
import {SteadyButton} from '@/components/ui/steady-button';
import {CLOSE_RANGE_MAX_DAYS, CLOSE_REMARK_MAX, closeCheckGroup, closeFailureOf, type AcceptedClock, type CloseAttendanceResult, type CloseCheckGroup, type CloseFailure, type CloseOpenItem} from '@/lib/attendance-close';
import {closeFailureText, closeOpenItemLines} from '@/lib/attendance-close-text';
import type {AttendancePaySay} from '@/lib/attendance-pay-text';
import {bulkJobActive, bulkJobPercent} from '@/lib/bulk-job';
import {formatDmy} from '@/lib/date-display';
import {closeAttendanceAction, startAttendanceCheckAction, stopAttendanceCloseAction, type CloseRefusal} from './close-actions';
import type {AttendancePaySearch} from './filters';
import {useCloseJob, type CloseJobReply} from './use-close-job';

/** What the window starts with: employees and dates to check, or a check or closing that the bell told about. */
export type CloseStart = {search: AttendancePaySearch; from: string; to: string; /** Null: everyone in the list. */ employmentIds: string[] | null; people: ReactNode; /** The largest numbers the check can come to. */ most: {employees: number; days: number}};
export type CloseWork = {key: string} & ({start: CloseStart} | {problem: ReactNode} | {check: string} | {close: string});

type CheckPerson = {employmentId: string; companyId: string; name: string; employeeCode: string | null; openItems: CloseOpenItem[]};
type Person = {id: string; name: string; code: string | null; items: CloseOpenItem[]};
type ClosingReply = CloseJobReply & {behind: boolean; checkId: string | null; names: {employmentId: string; name: string; employeeCode: string | null}[]};
type Refused = {code: CloseFailure; dates: string[]; error?: string};
const GROUPS = ['waiting', 'clock', 'other'] as const satisfies readonly CloseCheckGroup[];
type OpenGroup = (typeof GROUPS)[number];
const LINES = ['ready', 'waiting', 'clock', 'other', 'closed'] as const;
const LOST: CloseRefusal = {ok: false, code: 'lost', dates: []};
/** A check that was left a moment ago may still be stopping, and only one runs for a person. */
const RUNNING_TRIES = 5, RUNNING_WAIT_MS = 2000;
/** For a list that is not counted to its end, and for a check that the bell leads to: room for numbers of this length. */
export const CLOSE_MOST = {employees: 10_000, days: 10_000 * CLOSE_RANGE_MAX_DAYS};
/** The table of the result. On a phone its columns are close together, so that fewer lines break and more of them are in sight. */
const cell = 'py-2 pr-3 max-sm:px-1!';
const clockKey = (employmentId: string, date: string) => `${employmentId}|${date}`;
const missingDates = (items: readonly CloseOpenItem[]) => items.flatMap((item) => item.kind === 'missing_clock' ? [item] : []);

export function CloseWindow({work, titleId, leave, written, changed}: {
  work: CloseWork; titleId: string; leave: () => void; /** Whether leaving now would lose a remark. */ written: (is: boolean) => void; /** Something was closed: the page shows it. */ changed: () => void;
}) {
  const say = useTranslations('attendance.closing'), t = say as unknown as AttendancePaySay, tPay = useTranslations('attendance.payResults'), format = useFormatter();
  const start = 'start' in work ? work.start : null;
  const [checkId, setCheckId] = useState('check' in work ? work.check : null), [closeId, setCloseId] = useState('close' in work ? work.close : null);
  const [refused, setRefused] = useState<Refused | null>(null), [busy, setBusy] = useState<'check' | 'close' | 'stop' | null>(start ? 'check' : null), [group, setGroup] = useState<OpenGroup | null>(null);
  const [remarks, setRemarks] = useState<ReadonlyMap<string, string>>(new Map()), [clocks, setClocks] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const check = useCloseJob<CloseJobReply>('checks', closeId ? null : checkId), closing = useCloseJob<ClosingReply>('closes', closeId);
  // One press starts one job, also when its answer was lost and it is pressed again.
  const key = useRef({check: '', close: ''}), working = useRef(false), open = useRef(true);
  // The check that is running: when the window is left, nobody waits for it any more.
  const live = useRef<string | null>(null);
  useEffect(() => {open.current = true; return () => {open.current = false; if (live.current) void stopAttendanceCloseAction(live.current).catch(() => undefined);};}, []);

  const startCheck = useCallback(async () => {
    if (!start || working.current) return;
    working.current = true; key.current = {check: key.current.check || crypto.randomUUID(), close: ''};
    setRefused(null); setGroup(null); setCheckId(null); setCloseId(null); setClocks(new Map()); setBusy('check');
    const {search, from, to, employmentIds} = start;
    let answer = LOST as Awaited<ReturnType<typeof startAttendanceCheckAction>>;
    for (let at = 0; at < RUNNING_TRIES && open.current; at++) {
      answer = await startAttendanceCheckAction({search, from, to, employmentIds, operationKey: key.current.check}).catch(() => LOST);
      if (answer.ok || answer.code !== 'running') break;
      await new Promise((done) => setTimeout(done, RUNNING_WAIT_MS));
    }
    working.current = false;
    if (answer.ok || answer.code !== 'lost') key.current.check = '';
    // The window was left before the check had an id: it is stopped now.
    if (!open.current) {if (answer.ok) void stopAttendanceCloseAction(answer.jobId).catch(() => undefined); return;}
    setBusy(null);
    if (answer.ok) setCheckId(answer.jobId); else setRefused(answer);
  }, [start]);
  const begun = useRef(false);
  useEffect(() => {if (begun.current || !start) return; begun.current = true; void startCheck();}, [start, startCheck]);

  const checkJob = check.reply?.job ?? null, closeJob = closing.reply?.job ?? null, checking = !closeId && !refused && (busy === 'check' || (!!checkId && (!checkJob || bulkJobActive(checkJob.state)) && check.lost !== 'gone'));
  useEffect(() => {live.current = checking ? checkId : null;}, [checking, checkId]);
  const running = !!closeId && (!closeJob || bulkJobActive(closeJob.state)) && closing.lost !== 'gone', checked = !closeId && checkJob?.state === 'completed' ? checkJob.counters : null;
  const numbers = checked && {ready: checked.ready ?? 0, waiting: checked.waiting ?? 0, clock: checked.missingClock ?? 0, other: (checked.open ?? 0) - (checked.waiting ?? 0), closed: checked.closed ?? 0};
  const accepted = [...clocks].filter(([id, dates]) => dates.every((date) => remarks.get(clockKey(id, date))?.trim())), count = (numbers?.ready ?? 0) + accepted.length, stay = numbers ? numbers.waiting + numbers.other + numbers.clock - accepted.length : 0;

  const losing = !closeId && [...remarks.values()].some((remark) => remark.trim());
  useEffect(() => {written(losing); return () => written(false);}, [losing, written]);

  const ended = closeJob && !bulkJobActive(closeJob.state) ? closeJob.id : null, told = useRef<string | null>(null);
  useEffect(() => {if (ended && told.current !== ended) {told.current = ended; changed();}}, [ended, changed]);

  const close = async (from: string, accept: AcceptedClock[]) => {
    if (working.current) return;
    working.current = true; key.current.close ||= crypto.randomUUID(); setBusy('close'); setRefused(null);
    const answer = await closeAttendanceAction({checkId: from, accept, operationKey: key.current.close}).catch(() => LOST);
    working.current = false;
    if (answer.ok || answer.code !== 'lost') key.current.close = '';
    setBusy(null);
    if (answer.ok) {setCheckId(from); setCloseId(answer.jobId);} else setRefused(answer);
  };
  const accept = () => accepted.flatMap(([employmentId, dates]) => dates.map((date) => ({employmentId, date, remark: remarks.get(clockKey(employmentId, date))!.trim()})));
  const stop = async () => {
    const id = closeId ?? checkId;
    if (!id || working.current) return;
    working.current = true; setBusy('stop');
    // The next look at the job says whether it stopped or had ended already.
    await stopAttendanceCloseAction(id).catch(() => undefined);
    working.current = false; setBusy(null);
  };

  const range = closing.reply?.range ?? check.reply?.range ?? start, period = range ? range.from === range.to ? formatDmy(range.from) : tPay('period', {from: formatDmy(range.from), to: formatDmy(range.to)}) : null;
  const failed = refused ?? (check.lost === 'gone' && !closeId ? {code: 'check_expired', dates: []} satisfies Refused : checkJob?.state === 'failed' && !closeId ? jobFailure(checkJob) : closing.lost === 'gone' ? {code: 'lost', dates: []} satisfies Refused : null);
  const title = !period ? t('window.title') : closeId ? t(running ? 'window.titleClosing' : 'window.titleEnded', {period}) : t('window.titleCheck', {period});
  const from = closing.reply?.checkId ?? checkId, rest = !failed && !!from && !!closeJob && !running && (closeJob.state === 'cancelled' || (closeJob.state === 'failed' && ['wait_ended', 'unknown'].includes(jobFailure(closeJob).code)));
  const again = !!start && !checking && !running && (!!failed || (closeJob ? !rest : !!checkJob));
  const view = 'problem' in work ? 'problem' : failed ? 'refused' : closeId ? running ? 'closing' : 'ended' : checking ? 'checking' : checkJob?.state === 'cancelled' ? 'stopped' : 'checked';
  // A button that led to the next view is gone with the view before: the focus goes to the title and not out of the window. It shows no frame,
  // because nothing can be pressed there. The text below has one for who goes there with the Tab key to scroll it.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {const {activeElement} = document; if (!activeElement || activeElement === document.body) heading.current?.focus({preventScroll: true});}, [view, group]);

  return (
    <div className="flex h-[min(92dvh,42rem)] flex-col" data-close-window={view}>
      <h2 ref={heading} id={titleId} tabIndex={-1} className="shrink-0 px-5 pb-2 pt-5 text-base font-semibold outline-none!">{title}</h2>
      <div className="relative min-h-0 flex-1 overflow-y-auto px-5 pt-2 text-sm leading-relaxed -outline-offset-2!" tabIndex={0} role="group" aria-labelledby={titleId}>
        {'problem' in work ? <p>{work.problem}</p>
          : failed ? <Failure refused={failed} t={t} />
          : closeId ? running ? <Closing reply={closing.reply} lost={closing.lost === 'retrying'} t={t} /> : closeJob && <Ended job={closeJob} names={closing.reply?.names ?? []} t={t} />
          : checkJob?.state === 'cancelled' ? <p role="status">{t('window.checkStopped')}</p>
          : group ? <People key={group} checkId={checkId!} group={group} t={t} remarks={remarks} setRemarks={setRemarks} setClocks={setClocks} back={() => setGroup(null)} />
          : <>
            {start && <div className="text-muted-foreground" data-close-people="">{start.people}</div>}
            <CheckProgress reply={check.reply} lost={check.lost === 'retrying'} checking={checking} most={start?.most} t={t} />
            <table className="w-full border-y border-border text-sm" data-close-result="">
              <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className={`${cell} font-medium`}>{t('window.result')}</th><th scope="col" className={`${cell} text-right font-medium`}>{t('window.employees')}</th><th scope="col" className={cell}><span className="sr-only">{t('window.details')}</span></th></tr></thead>
              <tbody className="divide-y divide-border border-t border-border">
                {LINES.map((line) => {
                  const number = numbers?.[line] ?? null, shows = line === 'waiting' || line === 'clock' || line === 'other' ? line : null;
                  return (
                    <tr key={line} data-close-line={line}>
                      <th scope="row" className={`${cell} text-left font-normal`}>{t(`window.line.${line}`)}</th>
                      <td className={`${cell} w-20 text-right tabular-nums`}>{number === null ? <span className="text-muted-foreground">-</span> : format.number(number)}</td>
                      <td className={`${cell} text-right sm:w-48`}>{shows && <button type="button" onClick={() => setGroup(shows)} disabled={!number} className={`text-right text-primary hover:underline ${number ? '' : 'invisible'}`}>{t(`window.show.${shows}`)}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {checking && check.lost === 'no' && check.reply?.worker === 'unavailable' && <p role="alert" className="py-3">{t('window.noWorker')}</p>}
            {numbers && <div className="space-y-1 py-3" data-close-note="">
              <p>{t(count ? 'window.note' : numbers.closed && !stay ? 'window.allClosed' : 'window.nobody')}</p>
              {stay > 0 && <p>{t('window.stayOpen', {count: stay})}</p>}
              {accepted.length > 0 && <p>{t('window.accepted', {count: accepted.length})}</p>}
              {numbers.clock > accepted.length && <p>{t('window.canAccept')}</p>}
            </div>}
          </>}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-5 py-4">
        <button type="button" data-first-focus="" className={btnGhost} onClick={leave}>{t(closeId || 'problem' in work || failed ? 'window.leave' : 'window.cancel')}</button>
        {(checking || running) && <SteadyButton busy={busy === 'stop' || !!(closeJob ?? checkJob)?.cancelRequested} kind="processing" className={btnGhost} onClick={() => void stop()}>{t('window.stop')}</SteadyButton>}
        {rest && <SteadyButton busy={busy === 'close'} kind="processing" className={btnPrimary} onClick={() => void close(from, accept())}>{t('window.rest')}</SteadyButton>}
        {again && <SteadyButton busy={busy === 'check'} kind="processing" className={btnGhost} onClick={() => void startCheck()}>{t('window.again')}</SteadyButton>}
        {!closeId && !failed && !('problem' in work) && checkJob?.state !== 'cancelled' && (
          <SteadyButton busy={busy === 'close'} kind="processing" className={`${btnPrimary} aria-disabled:opacity-50`} aria-disabled={!count || undefined} onClick={() => {if (count && checkId) void close(checkId, accept());}}>{numbers ? t('window.close', {count}) : t('button.close')}</SteadyButton>
        )}
      </div>
    </div>
  );
}

const jobFailure = (job: CloseJobReply['job']): Refused => {const code = closeFailureOf(job.errors[0]?.ref); return {code, dates: [], ...(code === 'unknown' && job.error ? {error: job.error} : {})};};
function Failure({refused, t}: {refused: Refused; t: AttendancePaySay}) {
  return <div role="alert" className="space-y-2" data-close-failure={refused.code}><p>{closeFailureText(refused.code, t, refused.dates)}</p>{refused.error && <ErrorBanner message={refused.error} />}</div>;
}

/** How far the check is, and at the end how much was checked. All its sentences stand in one place, with the largest numbers they can have, so
 * that the table below keeps its own place; the bar lies on the upper edge of the table and takes no room. */
function CheckProgress({reply, lost, checking, most = CLOSE_MOST, t}: {reply: CloseJobReply | null; lost: boolean; checking: boolean; most?: CloseStart['most']; t: AttendancePaySay}) {
  const job = reply?.job, {employees = 0, days = 0} = job?.counters ?? {}, done = job ? Math.min(employees, Math.round(employees * job.stepsDone / Math.max(1, job.stepsTotal))) : 0;
  const text = lost ? t('window.lost') : !checking ? t('window.checked', {employees, days}) : !job || job.state === 'queued' || !employees ? t('window.starting') : t('window.checking', {done, total: employees});
  const room = [t('window.lost'), t('window.starting'), t('window.checking', {done: most.employees, total: most.employees}), t('window.checked', most)];
  return (
    <div className="relative grid pb-4 pt-2" data-close-progress="">
      <p role="status" className="col-start-1 row-start-1">{text}</p>
      {room.map((one) => <p key={one} aria-hidden="true" className="invisible col-start-1 row-start-1">{one}</p>)}
      <progress aria-hidden="true" value={checking ? job ? bulkJobPercent(job) : 0 : 100} max={100} className={`absolute inset-x-0 bottom-0 h-1.5 w-full accent-primary ${checking ? '' : 'invisible'}`} />
    </div>
  );
}

function Closing({reply, lost, t}: {reply: ClosingReply | null; lost: boolean; t: AttendancePaySay}) {
  const job = reply?.job, {employees = 0, closed = 0, changed = 0} = job?.counters ?? {};
  const text = lost ? t('window.lost') : !job ? t('window.starting') : job.cancelRequested ? t('window.stopping') : reply.worker === 'unavailable' ? t('window.noWorker') : reply.behind ? t('window.behind')
    : job.state === 'queued' || job.state === 'preparing' ? t('window.starting') : job.phase === 'marking' ? t('window.marking') : job.phase === 'waiting' ? t('window.waiting') : t('window.storing', {done: closed + changed, total: employees});
  return (
    <div className="space-y-3">
      <p role="status" className="min-h-12">{text}</p>
      <progress aria-hidden="true" value={job ? bulkJobPercent(job) : 0} max={100} className="h-1.5 w-full accent-primary" />
      <p>{t('window.note')}</p>
      <p className="text-muted-foreground">{t('window.mayLeave')}</p>
    </div>
  );
}

function Ended({job, names, t}: {job: CloseJobReply['job']; names: ClosingReply['names']; t: AttendancePaySay}) {
  const nameOf = new Map(names.map((one) => [one.employmentId, one]));
  if (job.state !== 'completed') {
    const closed = job.counters.closed ?? 0, failure = job.state === 'failed' ? jobFailure(job) : null;
    return <div className="space-y-2" role="alert" data-close-ended={job.state}><p>{failure ? closeFailureText(failure.code, t) : t('window.stopped')}</p><p>{t('window.closedUntilThen', {count: closed})}</p>{failure?.error && <ErrorBanner message={failure.error} />}</div>;
  }
  const result = job.result as CloseAttendanceResult, left = {attendance: result.changed.filter((row) => row.reason === 'attendance'), setting: result.changed.filter((row) => row.reason === 'setting')};
  return (
    <div className="space-y-3 pb-3" data-close-ended="completed">
      <p role="status" className="font-medium">{t('window.done', {employees: result.employees, days: result.days})}</p>
      {result.already > 0 && <p>{t('window.already', {count: result.already})}</p>}
      {result.open > 0 && <p>{t('window.left.open', {count: result.open})}</p>}
      {(['attendance', 'setting'] as const).map((why) => left[why].length > 0 && (
        <div key={why} data-close-left={why}>
          <p>{t(`window.left.${why}`, {count: left[why].length})}</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {left[why].flatMap((row) => {const who = nameOf.get(row.employmentId); return who ? [<li key={row.employmentId}>{who.name}{who.employeeCode ? ` (${who.employeeCode})` : ''} <DayLinks employmentId={row.employmentId} dates={row.dates} /></li>] : [];})}
          </ul>
        </div>
      ))}
      {result.allowancesLeft > 0 && <p>{t('window.left.allowances', {count: result.allowancesLeft})}</p>}
      {result.failed > 0 && <p>{t('window.left.failed')}</p>}
    </div>
  );
}

/** The dates, each with the employee's Attendance screen of that date in another tab: the window and its remarks stay as they are. */
function DayLinks({employmentId, dates}: {employmentId: string; dates: readonly string[]}) {
  return <>{dates.map((date, at) => <span key={date}>{at ? ', ' : ''}<a href={`/attendance/individual/${date}?emp=${employmentId}`} target="_blank" rel="noreferrer" className="whitespace-nowrap text-primary hover:underline">{formatDmy(date)}</a></span>)}</>;
}

/** The employees of one line of the result, with what keeps them open, 50 at a time. For a missing clock in or clock out HR can write a remark. */
function People({checkId, group, t, remarks, setRemarks, setClocks, back}: {
  checkId: string; group: OpenGroup; t: AttendancePaySay; remarks: ReadonlyMap<string, string>; setRemarks: (change: (was: ReadonlyMap<string, string>) => ReadonlyMap<string, string>) => void;
  setClocks: (change: (was: ReadonlyMap<string, readonly string[]>) => ReadonlyMap<string, readonly string[]>) => void; back: () => void;
}) {
  const [people, setPeople] = useState<readonly Person[]>([]), [next, setNext] = useState<string | null>(''), [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading'), [all, setAll] = useState('');
  const asking = useRef(false), request = useRef<AbortController | null>(null), heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(async (after: string) => {
    if (asking.current) return;
    asking.current = true; setState('loading'); request.current = new AbortController();
    const {signal} = request.current;
    try {
      const response = await fetch(`/attendance/payroll-results/checks/${checkId}?${new URLSearchParams({group, ...(after ? {after} : {})})}`, {cache: 'no-store', signal});
      if (!response.ok) throw new Error(String(response.status));
      const reply = await response.json() as {rows: CheckPerson[]; next: {employmentId: string; companyId: string} | null};
      if (signal.aborted) return;
      setPeople((was) => {
        const byId = new Map(was.map((one) => [one.id, one]));
        // Somebody with a line at two companies is one person here.
        for (const row of reply.rows) {const had = byId.get(row.employmentId); byId.set(row.employmentId, {id: row.employmentId, name: row.name, code: row.employeeCode, items: [...had?.items ?? [], ...row.openItems]});}
        return [...byId.values()];
      });
      if (group === 'clock') setClocks((was) => {
        const now = new Map(was);
        for (const row of reply.rows) now.set(row.employmentId, [...new Set([...now.get(row.employmentId) ?? [], ...missingDates(row.openItems).map((item) => item.date)])].sort());
        return now;
      });
      setNext(reply.next ? `${reply.next.employmentId}.${reply.next.companyId}` : null); setState('shown');
    } catch {if (!signal.aborted) setState('failed');} finally {asking.current = false;}
  }, [checkId, group, setClocks]);
  useEffect(() => {heading.current?.focus({preventScroll: true}); void load(''); return () => {request.current?.abort(); asking.current = false;};}, [load]);
  const put = (rows: readonly (readonly [string, string])[]) => setRemarks((was) => new Map([...was, ...rows]));

  return (
    <div className="space-y-3 pb-3" data-close-group={group}>
      <button type="button" onClick={back} className="text-primary hover:underline">← {t('window.back')}</button>
      <h3 ref={heading} tabIndex={-1} className="font-medium outline-none!">{t(`window.line.${group}`)}</h3>
      {group === 'clock' && <div className="space-y-2">
        <p className="text-muted-foreground">{t('window.remark.hint')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-56"><span className="text-xs text-muted-foreground">{t('window.remark.forAll')}</span><input value={all} maxLength={CLOSE_REMARK_MAX} onChange={(event) => setAll(event.target.value)} className={`${inputCls} w-full`} /></label>
          <button type="button" className={`${btnGhost} aria-disabled:opacity-50`} aria-disabled={!all.trim() || !people.length || undefined}
            onClick={() => {if (all.trim()) put(people.flatMap((one) => missingDates(one.items).map((item) => [clockKey(one.id, item.date), all] as const)));}}>{t('window.remark.useForAll')}</button>
        </div>
      </div>}
      <ul className="divide-y divide-border border-y border-border">
        {people.map((one) => (
          <li key={one.id} className="py-2" data-close-person={one.id}>
            <p className="font-medium">{one.name}{one.code && <span className="ml-2 text-xs font-normal text-muted-foreground">{one.code}</span>}</p>
            {group === 'clock' ? <ul className="mt-1 space-y-1">
              {missingDates(one.items).map((item) => (
                <li key={`${item.date}${item.side}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="basis-52"><DayLinks employmentId={one.id} dates={[item.date]} />{': '}{t(item.side === 'in' ? 'item.noClockIn' : 'item.noClockOut')}</span>
                  <input value={remarks.get(clockKey(one.id, item.date)) ?? ''} maxLength={CLOSE_REMARK_MAX} onChange={(event) => put([[clockKey(one.id, item.date), event.target.value]])} className={`${inputCls} min-w-0 flex-1 basis-48`}
                    aria-label={t('window.remark.label', {name: one.name, date: formatDmy(item.date)})} placeholder={t('window.remark.placeholder')} />
                </li>
              ))}
            </ul> : ([group, ...(['clock', 'other'] as const).filter((kind) => kind !== group)]).map((kind) => {
              // An employee is in one line of the result, by what comes first. What else keeps them open stands below it, under the name of its own line.
              const lines = closeOpenItemLines(one.items.filter((item) => closeCheckGroup([item]) === kind), t);
              return lines.length > 0 && <div key={kind} data-close-items={kind}>
                {kind !== group && <p className="mt-1">{t(`window.line.${kind}`)}</p>}
                <ul className="mt-0.5 text-muted-foreground">{lines.map((line) => <li key={line.text}>{line.text}{line.dates.length > 0 && <>: <DayLinks employmentId={one.id} dates={line.dates} /></>}</li>)}</ul>
              </div>;
            })}
          </li>
        ))}
      </ul>
      <p role="status" className="min-h-5 text-muted-foreground">{state === 'loading' ? t('window.loading') : state === 'failed' ? t('window.loadFailed') : ''}</p>
      {state !== 'loading' && (state === 'failed' || next !== null) && <button type="button" className={btnGhost} onClick={() => void load(next ?? '')}>{t(state === 'failed' ? 'window.retry' : 'window.more')}</button>}
    </div>
  );
}
