'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Info, Lock, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { PersonnelField } from '@/components/personnel-field';
import { Button, Card, inputCls } from '@/components/ui';
import { useActionFeedbackLabels } from '@/components/action-feedback';
import { ActionButton } from '@/components/ui/action-button';
import { DateField } from '@/components/ui/date-field';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { isActionRedirect } from '@/lib/action-feedback-result';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import {
  dayBefore, waitsForDate, wholeMonths,
  type LeaveBenefitDateFigure, type LeaveBenefitDatePart, type LeaveBenefitDatePreview, type LeaveBenefitDateSave, type LeaveBenefitDateUnavailable,
} from '@/lib/leave-benefit-date';
import { personnelDisplay, personnelInput } from '@/lib/personnel-form-contract';
import type { LeaveBenefitDateHistoryAnswer, LeaveBenefitDatePreviewAnswer, LeaveBenefitDateSaveAnswer } from './leave-benefit-date-actions';
import { LeaveBenefitDateHistory } from './leave-benefit-date-history';

/** The date rests this long before the comparison is asked for again. */
export const LEAVE_BENEFIT_DATE_ASK_AFTER_MS = 400;
/** How long a save may go unanswered before the card says it could not confirm it. */
export const LEAVE_BENEFIT_DATE_CONFIRM_WITHIN_MS = 20_000;

type Translate = (key: string, values?: Record<string, string>) => string;
type SaveInput = { employmentId: string; ticked: boolean; benefitOn: string; reason: string; fingerprint: string; confirmBelowZero: boolean };
type Problem = { text: string; tone: 'refused' | 'uncertain'; again?: true };
/** Are the figures on screen the answer for the date on screen? `idle` = nothing is asked: no date is in use and none is entered. */
type Stage = 'idle' | 'working' | 'answered' | 'failed';

const days2 = (n: number) => n.toFixed(2);

/**
 * 7ee0135e revision 3 — Profile > Leave > Benefit Effective: the employee's Job Grade, the benefit effective date, and one
 * tick box that says whether leave follows that date.
 *
 * Every day on this card comes from the service (core/leave-benefit-date.ts). Save sends back the fingerprint of the figures
 * on screen, so what is saved is what was shown.
 *
 * NOTHING IS FILLED IN FOR HR (52307561 revision 2). Without a date in use the box is not ticked, the date is empty and nothing
 * else is shown or asked for. Ticking opens the comparison at its full height, and HR enters the date: any calendar date. Taking
 * the tick away closes it again. With a date in use the comparison is asked for when the card is first seen, and unticking says
 * in one line what taking the date away does. Where a date changes nothing the service says why (`noDifference`).
 *
 * The card holds still. The Job Grade, the date and the box never move; the boxes, the line under them and the message each
 * keep one height and scroll inside it, so no prompt, answer, late answer or refusal moves a field.
 */
export function LeaveBenefitDateCard({ employmentId, gradeName, gradeStartedOn, inUse, unavailable, canEdit, movementHref, tablesHref, preview: askPreview, save, history,
  askAfterMs = LEAVE_BENEFIT_DATE_ASK_AFTER_MS, confirmWithinMs = LEAVE_BENEFIT_DATE_CONFIRM_WITHIN_MS }: {
  employmentId: string;
  gradeName: string;
  /** These three as the page was drawn (`leaveBenefitDateInUse`). null = the start of the Job Grade is not known. */
  gradeStartedOn: string | null;
  /** The date in use; null = the box is not ticked. */
  inUse: string | null;
  /** Why the box and the date cannot be used at all. */
  unavailable: LeaveBenefitDateUnavailable | null;
  /** May this administrator maintain the employee? The service checks it again for the comparison and for the save. */
  canEdit: boolean;
  movementHref: string;
  tablesHref: string;
  preview: (input: { employmentId: string; benefitOn?: string }) => Promise<LeaveBenefitDatePreviewAnswer>;
  save: (input: SaveInput) => Promise<LeaveBenefitDateSaveAnswer>;
  history: (employmentId: string) => Promise<LeaveBenefitDateHistoryAnswer>;
  askAfterMs?: number;
  confirmWithinMs?: number;
}) {
  const t = useTranslations('people.detail');
  const tb: Translate = (key, values) => t(`benefitEffective.${key}`, values);
  const labels = useActionFeedbackLabels();
  const router = useRouter();
  const ids = useId();
  const card = useRef<HTMLDivElement>(null);
  /** Only the newest question's answer is shown; an answer that comes late to an older one is dropped. */
  const question = useRef(0);
  const attempt = useRef(0);
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  /** Only a date in use has something to compare as the page opens. */
  const [asksOnOpening] = useState(canEdit && !unavailable && inUse !== null);
  const [ticked, setTicked] = useState(inUse !== null);
  /** The date in use: as the page was drawn, then as the service last said. */
  const [live, setLive] = useState(inUse);
  /** undefined = HR has not touched it: the date in use is shown, or none. */
  const [entered, setEntered] = useState<string | undefined>(undefined);
  const [figures, setFigures] = useState<LeaveBenefitDatePreview | null>(null);
  const [stage, setStage] = useState<Stage>(asksOnOpening ? 'working' : 'idle');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The same, readable before the next drawing: one press sends one save. */
  const inFlight = useRef(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const take = useCallback((answer: LeaveBenefitDatePreview) => {
    setFigures(answer);
    setLive(answer.inUse);
    setStage('answered');
  }, []);
  /** `benefitOn` undefined = the date in use. */
  const ask = useCallback((benefitOn: string | undefined) => {
    const id = ++question.current;
    setStage('working');
    const failed = (text: string) => {
      if (question.current !== id) return;
      setStage('failed');
      setProblem({ text, tone: 'refused', again: true });
    };
    void askPreview({ employmentId, benefitOn }).then((answer) => {
      if (answer.status !== 'ok') return failed(answer.message);
      if (question.current === id) take(answer.preview);
    }).catch((error: unknown) => { if (!isActionRedirect(error)) failed(''); });
  }, [askPreview, employmentId, take]);
  /** No date to ask about: the figures go, and an answer that is still under way is dropped. */
  const forget = () => {
    question.current += 1;
    setFigures(null);
    setStage('idle');
  };

  // The Leave tab is drawn with the page and hidden until it is opened, so the comparison is asked for when it is first seen.
  useEffect(() => {
    if (!asksOnOpening) return;
    const el = card.current;
    if (!el || typeof IntersectionObserver === 'undefined') { ask(undefined); return; }
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      ask(undefined);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [ask, asksOnOpening]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(waiting.current); question.current += 1; };
  }, []);

  /** The date belongs to the tick: without it the field is empty, also while one is in use. */
  const date = ticked ? (entered ?? live ?? '') : '';
  /** Ticked, and no date yet: the comparison keeps its place and asks for one. */
  const noDate = ticked && date === '';
  const planned: LeaveBenefitDateSave | null = figures ? (ticked ? figures.set : figures.clear) : null;
  const blocked = unavailable ?? figures?.unavailable ?? null;
  const usable = canEdit && !saving && !blocked;
  const dateOff = !usable || !ticked;
  /** Not ticked and no date in use: there is nothing to compare, to give a reason for or to save. A refusal stays until it is read. */
  const open = canEdit && !unavailable && (ticked || live !== null || problem !== null);
  const savable = !!planned && stage === 'answered' && problem?.tone !== 'uncertain';
  const canSave = savable && !saving;
  /** Also while it is being saved: what HR confirmed stays in sight, and nothing moves. */
  const needsConfirmation = savable && !!planned?.belowZero;
  const ready = canSave && reason.trim().length > 0 && (!planned?.belowZero || confirmed);

  const since = figures ? figures.gradeStartedOn : gradeStartedOn;
  /** In the one place under the date: how to enter one, or why nobody can. It keeps that place while the box is ticked. */
  const hinted = !!unavailable || (canEdit && !blocked && !ticked);

  const changed = () => {
    // After an unanswered save, what is entered now is a new question: a late refusal of the old one is not shown on it.
    if (problem?.tone === 'uncertain') attempt.current += 1;
    setProblem(null);
    setConfirmed(false);
    clearTimeout(waiting.current);
  };
  const changeDate = (next: string) => {
    changed();
    setEntered(next);
    if (next === '') { forget(); return; }
    question.current += 1;
    setStage('working');
    waiting.current = setTimeout(() => ask(next), askAfterMs);
  };
  const changeTick = (next: boolean) => {
    changed();
    setTicked(next);
    // The date HR typed goes with the tick, both ways.
    setEntered(undefined);
    if (live === null) { forget(); setReason(''); return; }
    // The figures of the date in use say both ways: an answer already here, or on its way, is not asked for twice.
    if (stage === 'answered' ? figures?.benefitOn === live : stage === 'working' && entered === undefined) return;
    ask(undefined);
  };
  const askAgain = () => { changed(); ask(entered); };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || !planned || inFlight.current) return;
    const id = ++attempt.current;
    const shown = () => attempt.current === id;
    const finished = () => { inFlight.current = false; setSaving(false); };
    inFlight.current = true;
    setSaving(true);
    setProblem(null);
    const timer = setTimeout(() => {
      if (!shown()) return;
      finished();
      setProblem({ text: tb('uncertain'), tone: 'uncertain' });
    }, confirmWithinMs);
    void save({ employmentId, ticked, benefitOn: date, reason, fingerprint: planned.fingerprint, confirmBelowZero: planned.belowZero && confirmed }).then(
      (answer): LeaveBenefitDateSaveAnswer | 'uncertain' | null => answer,
      (error: unknown) => (isActionRedirect(error) ? null : 'uncertain' as const),
    ).then((answer) => {
      clearTimeout(timer);
      if (answer !== null && answer !== 'uncertain' && answer.status === 'saved') toast.success(answer.message);
      if (!mounted.current || !shown()) return;
      finished();
      if (answer === null) return;
      if (answer === 'uncertain') { setProblem({ text: tb('uncertain'), tone: 'uncertain' }); return; }
      if (answer.status === 'saved') {
        setProblem(null);
        setReason('');
        setConfirmed(false);
        setEntered(undefined);
        setLive(ticked ? date : null);
        // The date taken away leaves nothing to compare: the card is back to the empty date and the box.
        if (ticked) ask(undefined); else forget();
        redrawPageKeepingFrame(router);
        return;
      }
      // The figures moved on while the card was open: the new ones are shown, and HR reads them before saving again.
      if (answer.preview) { question.current += 1; take(answer.preview); }
      setConfirmed(false);
      setProblem({ text: answer.message, tone: 'refused' });
    });
  };

  return (
    <Card id="section-benefit-effective" data-testid="benefit-effective-card" ref={card}>
      <div data-ui-section-header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 text-sm font-medium">
        <span>{tb('title')}</span>
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setHistoryOpen(true)} data-testid="benefit-effective-view-history">
          {tb('viewHistory')}
        </button>
      </div>
      <form onSubmit={submit} noValidate aria-busy={saving} className="space-y-4 p-4 text-sm">
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
          <div>
            <PersonnelField fieldId="leave.grade_and_benefit_scheme.gradename" labelKey="people.detail.benefitEffective.colGrade">
              <span className="relative block">
                <input {...personnelDisplay('leave.grade_and_benefit_scheme.gradename')} className={`${inputCls} bg-muted pr-9 text-muted-foreground`} value={gradeName} readOnly disabled aria-readonly="true" />
                <Lock aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              </span>
            </PersonnelField>
            <p className="mt-1 min-h-8 text-xs text-muted-foreground md:min-h-4">
              {since ? tb('gradeSince', { date: formatDmy(since) }) : tb('gradeChanges')}
            </p>
            {/* On its own line: a start date that a later answer corrects may not push the link along. */}
            <p className="text-xs"><Link href={movementHref} className="text-primary hover:underline" data-testid="benefit-effective-change-grade">{t('movement.newEvent')}</Link></p>
          </div>
          <div>
            <PersonnelField fieldId="leave.grade_and_benefit_scheme.benefiteffectivedate" mode="record">
              <DateField {...personnelInput('leave.grade_and_benefit_scheme.benefiteffectivedate', 'record')} label={tb('dateLabel')}
                // Grey as the Job Grade beside it, in place of the field's own fading, which leaves an empty box white.
                className={dateOff ? `${inputCls} bg-muted text-muted-foreground opacity-100!` : inputCls}
                value={date} emptyText="DD-MMM-YYYY" disabled={dateOff} aria-describedby={hinted ? `${ids}-date-hint` : undefined} onChange={(event) => changeDate(event.target.value)} />
            </PersonnelField>
            <p id={`${ids}-date-hint`} aria-hidden={!hinted || undefined} className={`mt-1 text-xs text-muted-foreground ${hinted ? '' : 'invisible'}`} data-testid="benefit-effective-date-hint">
              {tb(unavailable ? `refusal.${unavailable}` : 'dateHint.tick')}
            </p>
            <label className="mt-2 flex items-start gap-2">
              <input {...personnelInput('leave.grade_and_benefit_scheme.followsbenefitdate', 'record')} className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={ticked} disabled={!usable} onChange={(event) => changeTick(event.target.checked)} />
              <span>{tb('follow')}</span>
            </label>
          </div>
        </div>
        {open && (
          <>
            {ticked && <Comparison figures={figures} date={date} live={live} stale={stage !== 'answered'} tb={tb} />}
            {/* Two areas of a fixed height, by the width of the card and not of the window. A balance below zero has to be confirmed
                before Save works, so that line takes its place at the bottom, always in sight, and only the message above it scrolls.
                Each reaches a little into the card's own edge, where its bar has room beside the text. */}
            <div className="@container relative space-y-4">
              {ticked && (
                <ScrollRegion label={tb('scroll.notes')} testId="benefit-effective-notes" className="-mr-2 h-15 overflow-y-auto pr-2 text-xs leading-5 text-muted-foreground @2xl:h-10">
                  <Notes figures={figures} tb={tb} />{' '}
                  <Link href={tablesHref} className="text-primary hover:underline" data-testid="benefit-effective-change-tables">{tb('changeTables')}</Link>
                </ScrollRegion>
              )}
              <div className="relative flex h-45 flex-col gap-1.5 @2xl:h-20" data-testid="benefit-effective-area">
                <ScrollRegion label={tb('scroll.message')} testId="benefit-effective-message" className="-mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
                  {(problem || !noDate) && <Message problem={problem} working={stage === 'working'} figures={figures} ticked={ticked} planned={planned} tb={tb} onAgain={askAgain} />}
                </ScrollRegion>
                {needsConfirmation && (
                  <label className="flex shrink-0 items-start gap-2" data-testid="benefit-effective-below-zero">
                    <input type="checkbox" name="confirmBelowZero" className="mt-0.5 size-4 shrink-0 accent-primary" checked={confirmed} disabled={saving}
                      onChange={(event) => setConfirmed(event.target.checked)} />
                    <span>{tb('belowZeroConfirm')}</span>
                  </label>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block min-w-0 flex-1" htmlFor={`${ids}-reason`}>
                <span className="mb-1 block text-xs font-medium text-muted-foreground">{tb('reasonLabel')}</span>
                <input id={`${ids}-reason`} type="text" name="leaveBenefitDateReason" className={`${inputCls} disabled:bg-muted`} value={reason} maxLength={200} aria-required="true"
                  disabled={!planned || saving} onChange={(event) => setReason(event.target.value)} />
              </label>
              {/* As wide as its own "Saving…", in every language, so pressing it moves nothing. */}
              <span className="inline-grid shrink-0 self-end text-sm font-medium">
                <span aria-hidden="true" className="invisible col-start-1 row-start-1 inline-flex h-9 items-center gap-2 whitespace-nowrap px-4"><span className="action-spinner" />{labels.saving}</span>
                <ActionButton type="submit" actionKind="saving" aria-busy={saving} disabled={!ready}
                  className="col-start-1 row-start-1 inline-flex h-9 min-w-24 items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                  {tb('save')}
                </ActionButton>
              </span>
            </div>
          </>
        )}
        {!canEdit && (
          <p className="text-xs text-muted-foreground" data-testid="benefit-effective-view-only">
            {tb('viewOnly')}{' '}
            <Link href={tablesHref} className="text-primary hover:underline" data-testid="benefit-effective-change-tables">{tb('changeTables')}</Link>
          </p>
        )}
      </form>
      <LeaveBenefitDateHistory open={historyOpen} onClose={() => setHistoryOpen(false)} employmentId={employmentId} load={history} />
    </Card>
  );
}

const isCalendarYear = (year: { from: string; to: string }) => year.from.endsWith('-01-01') && year.to === `${year.from.slice(0, 4)}-12-31`;

/** With the box ticked, "Leave days for 2026, both ways": the two boxes, or as long as there is no date one that asks for it. All
 *  of it keeps its size, and on a phone the heading keeps two lines, because only an answer says which leave year it is. */
function Comparison({ figures, date, live, stale, tb }: { figures: LeaveBenefitDatePreview | null; date: string; live: string | null; stale: boolean; tb: Translate }) {
  const year = figures?.leaveYear;
  const title = !year ? tb('bothWays') : isCalendarYear(year) ? tb('bothWaysYear', { year: year.from.slice(0, 4) }) : tb('bothWaysPeriod', { from: formatDmy(year.from), to: formatDmy(year.to) });
  const heading = <h3 className="mb-2 flex min-h-10 items-end font-medium md:min-h-5">{title}</h3>;
  if (!date) {
    return (
      <div>
        {heading}
        {/* As high as the two boxes together, one under the other or side by side. */}
        <p role="status" className="flex h-184 items-center justify-center rounded-lg border-2 border-dashed border-border px-4 text-center text-muted-foreground md:h-89" data-testid="benefit-effective-enter-date">{tb('enterDate')}</p>
      </div>
    );
  }
  // Until the first answer the boxes are named by the date on screen; then by the date their figures are for.
  const shown = figures ? figures.benefitOn : date;
  return (
    <div>
      {heading}
      <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${stale && figures ? 'opacity-60' : ''}`} data-stale={stale}>
        <Way testId="not-ticked" title={tb('notTicked')} badge={tb(live === null ? 'inUseNow' : 'ifYouUntick')} tb={tb}>
          {figures && <Follows>{tb(`reference.${figures.reference}`, { ...tableNames(figures, tb), date: formatDmy(figures.gradeStartedOn && figures.reference === 'latestGrade' ? figures.gradeStartedOn : figures.joinedOn) })}</Follows>}
          {figures && <Figures figures={figures} rows={figures.notTicked} way="notTicked" tb={tb} />}
        </Way>
        <Way testId="ticked" title={shown ? tb('tickedFrom', { date: formatDmy(shown) }) : tb('ticked')} badge={tb(live !== null && shown === live ? 'inUseNow' : 'afterSave')} chosen tb={tb}>
          {figures?.ticked && <Follows>{tb('reference.entered', { date: formatDmy(figures.benefitOn) })}</Follows>}
          {figures?.ticked && waitsForDate(figures) && (
            <p className="text-xs text-muted-foreground" data-testid="benefit-effective-to-come">{tb('toCome', { ...tableNames(figures, tb), date: formatDmy(figures.benefitOn) })}</p>
          )}
          {figures && (figures.ticked ? <Figures figures={figures} rows={figures.ticked} way="ticked" tb={tb} /> : <p className="text-muted-foreground">{tb('noComparison')}</p>)}
        </Way>
      </div>
    </div>
  );
}

/** The first line of each box: which date leave follows that way. */
const Follows = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground" data-testid="benefit-effective-reference">{children}</p>;

/** On a phone the ticked box is the taller one: only it has a line for each table, and says what applies until the date. */
function Way({ testId, title, badge, chosen = false, tb, children }: { testId: string; title: string; badge: string; chosen?: boolean; tb: Translate; children: ReactNode }) {
  return (
    <section data-testid={`benefit-effective-${testId}`} data-chosen={chosen} aria-label={title}
      className={`relative flex ${testId === 'ticked' ? 'h-105' : 'h-76'} flex-col rounded-lg border-2 md:h-89 ${chosen ? 'border-primary bg-primary/5' : 'border-border'}`}>
      <div className="mx-3 flex shrink-0 items-start justify-between gap-2 border-b border-border pb-2 pt-2.5">
        <h4 className="font-medium">{title}</h4>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${chosen ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`} data-testid={`benefit-effective-${testId}-badge`}>{badge}</span>
      </div>
      <ScrollRegion label={tb('scroll.days', { way: title })} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-2">{children}</ScrollRegion>
    </section>
  );
}

const tableNames = (figures: LeaveBenefitDatePreview, tb: Translate) => ({ kept: figures.keptGradeName ?? tb('notRecorded'), grade: figures.gradeName ?? tb('notRecorded') });

/** "18.00 days", or "14.00, then 18.00 days", the numbers as large as `className` says. */
function Days({ days, then, className }: { days: number; then?: number; className?: string }) {
  const t = useTranslations('people.detail');
  const n = (chunks: ReactNode) => <span className={className}>{chunks}</span>;
  return then === undefined ? t.rich('benefitEffective.days', { days: days2(days), n }) : t.rich('benefitEffective.daysThen', { days: days2(days), then: days2(then), n });
}

/** One leave type: its days, the lines that say where they come from, and the balance. */
function Figure({ id, leaveType, days, lines, balance, tb }: { id: string; leaveType: string; days: ReactNode; lines: ReactNode; balance: number; tb: Translate }) {
  return (
    <div data-testid={`benefit-effective-figure-${id}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{leaveType}</span>
        <span className="text-right text-xs tabular-nums text-muted-foreground">{days}</span>
      </div>
      <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">{lines}</div>
      <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t border-border pt-1.5"><span>{tb('balanceLeft')}</span><span className="font-semibold tabular-nums">{days2(balance)}</span></div>
    </div>
  );
}
const LARGE = 'text-xl font-bold text-foreground';

function Figures({ figures, rows, way, tb }: { figures: LeaveBenefitDatePreview; rows: LeaveBenefitDateFigure[]; way: 'notTicked' | 'ticked'; tb: Translate }) {
  const locale = useLocale();
  if (!rows.length) {
    if (!figures.same.length) return <p className="text-muted-foreground">{tb('noTablesConfigured')}</p>;
    // The date is before this leave year: one table for the whole of it, and its days and balance are named as in the approved
    // picture. For any other reason the leave types are listed.
    if (figures.noDifference === 'beforeLeaveYear' && figures.same.every((row) => row.wholeYear)) {
      return figures.same.map(({ leaveTypeId, leaveType, days, wholeYear }) => (
        <Figure key={leaveTypeId} id={leaveTypeId} leaveType={leaveType} days={<Days days={days} className={LARGE} />} tb={tb}
          lines={<p>{tb('partWholeYear', { grade: tableNames(figures, tb).grade, tableDays: String(wholeYear!.tableDays) })}</p>}
          balance={way === 'ticked' ? wholeYear!.tickedBalance : wholeYear!.balance} />
      ));
    }
    return (
      <ul className="space-y-1">
        {figures.same.map((row) => (
          <li key={row.leaveTypeId} className="flex items-baseline justify-between gap-3"><span>{row.leaveType}</span><span className="tabular-nums"><Days days={row.days} /></span></li>
        ))}
      </ul>
    );
  }
  return rows.map((row) => {
    // Within this leave year both figures are said together. A date in a later one leaves this year's figure alone.
    const steps = row.then?.thisYear ? row.then : undefined;
    return (
      <Figure key={row.leaveTypeId} id={row.leaveTypeId} leaveType={row.leaveType} balance={row.balance} tb={tb}
        days={<>
          <Days days={row.days} then={steps?.days} className={LARGE} />
          {row.difference !== 0 && !steps && <span className={`ml-1 font-medium ${row.difference < 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{tb(row.difference < 0 ? 'fewer' : 'more', { days: days2(Math.abs(row.difference)) })}</span>}
        </>}
        lines={<>
          {row.parts.map((part) => <p key={part.from}>{partLine(part, row, figures, locale, tb)}</p>)}
          {row.then && <p>{tb('partFrom', { grade: tableNames(figures, tb).grade, tableDays: String(row.then.tableDays), date: formatDmy(row.then.on), days: days2(row.then.days) })}</p>}
          {row.nextYear && <p>{isCalendarYear(row.nextYear)
            ? tb('nextYear', { year: row.nextYear.from.slice(0, 4), days: days2(row.nextYear.days) })
            : tb('nextPeriod', { from: formatDmy(row.nextYear.from), to: formatDmy(row.nextYear.to), days: days2(row.nextYear.days) })}</p>}
          {row.byToday !== null && <p>{tb('byToday', { date: formatDmy(figures.asOf), days: days2(row.byToday) })}</p>}
        </>} />
    );
  });
}

/** "JG1 table, 14 days, for January to September: 10.50." */
function partLine(part: LeaveBenefitDatePart, row: LeaveBenefitDateFigure, figures: LeaveBenefitDatePreview, locale: string, tb: Translate): string {
  const values = { grade: (part.grade === 'kept' ? figures.keptGradeName : figures.gradeName) ?? tb('notRecorded'), tableDays: String(part.tableDays), days: days2(part.days) };
  if (row.then?.thisYear) return tb('partUntil', { ...values, date: formatDmy(dayBefore(row.then.on)) });
  if (row.parts.length === 1 && figures.leaveYear?.from === part.from && figures.leaveYear.to === part.to) return tb('partWholeYear', values);
  const months = wholeMonths(part.from, part.to);
  if (!months) return tb('partDates', { ...values, from: formatDmy(part.from), to: formatDmy(part.to) });
  const name = (month: number) => new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 1)));
  return months.from === months.to ? tb('partMonth', { ...values, month: name(months.from) }) : tb('partMonths', { ...values, from: name(months.from), to: name(months.to) });
}

/** The leave types the two boxes leave out, and what the figures rest on. Where nothing differs the boxes list every leave type
 *  themselves, so only the reasons are left to say: without them HR reads "No difference" and not why. */
function Notes({ figures, tb }: { figures: LeaveBenefitDatePreview | null; tb: Translate }) {
  if (!figures?.ticked) return null;
  const list = (names: readonly string[]) => names.join(', ');
  const minimum = figures.ticked.filter((row) => row.legalMinimumUsed).map((row) => row.leaveType);
  return [
    figures.ticked.length && figures.same.length ? tb('sameToday', { list: list(figures.same.map((row) => tb('sameItem', { leaveType: row.leaveType, days: days2(row.days) }))) }) : null,
    minimum.length ? tb('minimumUsed', { list: list(minimum) }) : null,
    figures.notSplit.length ? tb('notSplit', { list: list(figures.notSplit) }) : null,
    figures.frozen.length ? tb('frozen', { list: list(figures.frozen) }) : null,
  ].filter(Boolean).join(' ');
}

/** Why the date changes nothing, in one or two sentences; null = it does, or the two tables give the same days. */
function reasonOf(figures: LeaveBenefitDatePreview, tb: Translate): string | null {
  const why = figures.noDifference;
  return why && why !== 'sameDays' ? tb(`why.${why}`, { grade: tableNames(figures, tb).grade, joined: formatDmy(figures.joinedOn) }) : null;
}
/** Reasons that say by themselves that nothing changes. */
const COMPLETE: readonly (string | null)[] = ['beforeLeaveYear', 'beforeJoining'];

/**
 * The tick taken from a date in use, before Save: what goes back, from the figures of that date. "Annual Leave for 2026 goes from
 * 15.00 to 18.00 days. Balance left goes from 8.00 to 11.00.", once for each balance Save corrects. Where the leave year's days stay
 * the same, or the balance is of a later leave year that was already opened, the balance is all there is to say.
 */
function Clearing({ figures, planned, tb }: { figures: LeaveBenefitDatePreview; planned: LeaveBenefitDateSave; tb: Translate }) {
  const t = useTranslations('people.detail');
  const n = (chunks: ReactNode) => <strong className="font-semibold tabular-nums">{chunks}</strong>;
  const say = (key: string, before: number, after: number, values: Record<string, string> = {}) =>
    t.rich(`benefitEffective.clearing.${key}`, { ...values, before: days2(before), after: days2(after), n });
  const daysOf = (rows: LeaveBenefitDateFigure[] | null, change: LeaveBenefitDateSave['changes'][number]) =>
    (change.ahead ? undefined : rows?.find((row) => row.leaveTypeId === change.leaveTypeId)?.days);
  const year = figures.leaveYear;
  const line = (change: LeaveBenefitDateSave['changes'][number]) => {
    const [now, back] = [daysOf(figures.ticked, change), daysOf(figures.notTicked, change)];
    if (!year || now === undefined || back === undefined || now === back) {
      const leaveType = change.ahead ? tb('leaveTypeYear', { leaveType: change.leaveType, year: String(change.year) }) : change.leaveType;
      return say('balanceOf', change.before, change.after, { leaveType });
    }
    return (
      <>
        {isCalendarYear(year)
          ? say('year', now, back, { leaveType: change.leaveType, year: year.from.slice(0, 4) })
          : say('period', now, back, { leaveType: change.leaveType, from: formatDmy(year.from), to: formatDmy(year.to) })}{' '}
        {say('balance', change.before, change.after)}
      </>
    );
  };
  const start = tb('clearing.start');
  const given = planned.notGivenYet ? ` ${tb('notGivenYet')}` : '';
  if (!planned.changes.length) return <p>{start} {tb('noBalanceChange')}{given}</p>;
  return planned.changes.map((change, i) => (
    <p key={`${change.leaveTypeId}|${change.year}`}>{i === 0 ? `${start} ` : ''}{line(change)}{i === planned.changes.length - 1 ? given : ''}</p>
  ));
}

const TONES = {
  info: 'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100',
  change: 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100',
  refused: 'border-destructive/30 bg-destructive/10 text-destructive',
} as const;

function Message({ problem, working, figures, ticked, planned, tb, onAgain }: {
  problem: Problem | null; working: boolean; figures: LeaveBenefitDatePreview | null; ticked: boolean; planned: LeaveBenefitDateSave | null; tb: Translate; onAgain: () => void;
}) {
  const box = (tone: keyof typeof TONES, children: ReactNode, role: 'alert' | 'status' = 'status') => {
    const Icon = tone === 'info' ? Info : TriangleAlert;
    return (
      <div role={role} data-tone={tone} className={`flex items-start gap-2 rounded-md border px-3 py-2 ${TONES[tone]}`}>
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 space-y-0.5">{children}</div>
      </div>
    );
  };
  if (problem) {
    return box(problem.tone === 'uncertain' ? 'change' : 'refused', (
      <p>
        {problem.text || tb('failed')}
        {problem.again && <>{' '}<Button type="button" size="sm" variant="outline" className="ml-1 h-6 px-2 text-xs" onClick={onAgain}>{tb('tryAgain')}</Button></>}
      </p>
    ), 'alert');
  }
  if (working || !figures) return <p role="status" className="px-3 py-2 text-muted-foreground">{tb('working')}</p>;
  if (figures.unavailable) return box('info', <p>{tb(`refusal.${figures.unavailable}`)}</p>);
  if (ticked && figures.issue) return box('refused', <p>{tb(`refusal.${figures.issue}`)}</p>, 'alert');
  if (!ticked) return planned && box('info', <Clearing figures={figures} planned={planned} tb={tb} />);
  const reason = reasonOf(figures, tb);
  if (!planned && waitsForDate(figures)) {
    return box('info', <p>{tb('inUseToCome', { ...tableNames(figures, tb), until: formatDmy(dayBefore(figures.benefitOn!)), date: formatDmy(figures.benefitOn) })}</p>);
  }
  if (!planned) return box('info', <p>{tb('inUse')}{reason ? ` ${reason}` : ''}</p>);
  // One line for each balance; what does not change follows the last of them, as in the approved picture.
  const after = `${tb('takenStays')}${planned.notGivenYet ? ` ${tb('notGivenYet')}` : ''}`;
  /** What the day itself brings to this leave year's balance, when the figure steps on it. */
  const later = (change: LeaveBenefitDateSave['changes'][number]) => {
    const row = change.ahead ? undefined : figures.ticked?.find((figure) => figure.leaveTypeId === change.leaveTypeId);
    if (!row?.then?.thisYear) return '';
    const days = row.then.days - row.days;
    return ` ${tb(days < 0 ? 'laterTakes' : 'laterAdds', { date: formatDmy(row.then.on), days: days2(Math.abs(days)) })}`;
  };
  const lines = planned.changes.map((change, i) => {
    const values = { days: days2(Math.abs(change.days)), leaveType: change.ahead ? tb('leaveTypeYear', { leaveType: change.leaveType, year: String(change.year) }) : change.leaveType, before: days2(change.before), after: days2(change.after) };
    return <p key={`${change.leaveTypeId}|${change.year}`}>{tb(change.days < 0 ? 'takes' : 'adds', values)}{later(change)}{i === planned.changes.length - 1 ? ` ${after}` : ''}</p>;
  });
  if (lines.length) return box('change', <>{lines}{reason && <p>{reason}</p>}</>);
  if (reason && COMPLETE.includes(figures.noDifference)) return box('info', <p>{reason}</p>);
  const why = reason ?? (figures.ticked?.length === 0 ? tb('noDifference') : null);
  return box('info', <p>{why ? `${why} ` : ''}{tb('noBalanceChange')}{planned.notGivenYet ? ` ${tb('notGivenYet')}` : ''}</p>);
}
