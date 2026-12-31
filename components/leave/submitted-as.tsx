'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { DAY_DASH } from '@/lib/day-format';
import type { ShortNoticeSetting, ShortNoticeSubmission } from '@/lib/leave-short-notice';
import { cn } from '@/lib/utils';
import type { LeaveOverrideNotice } from '../leave-duration-fields';
import { SameSpace } from '../ui/same-space';

/** A leave type on the form for which HR's setting is on. */
export type ShortNoticeType = { id: string; label: string; shortNotice: ShortNoticeSetting };

/**
 * 559b2b0e — "WILL BE SUBMITTED AS": while HR's setting "When the minimum advance notice is not met, submit as Emergency Leave"
 * is on for the leave type chosen, the form says what the application will be submitted as, above everything that follows from
 * it. The server's answer for the dates on the form (the preview) is what is shown; nothing is asked and nothing is decided
 * here. The original leave type cannot be kept: another start date takes the message away.
 *
 * IT HOLDS STILL. The room of the longest thing it can say is there from the start (unseen copies of it), so what stands
 * below does not move when the dates change, and while the days are counted again the last answer stays, dimmed.
 */
export function SubmittedAs({ chosen, known, conversion, to, busy, detail, roomFor }: {
  /** The leave type chosen, with its setting; a page from before HR switched it on has none. */
  chosen: { label: string; shortNotice?: ShortNoticeSetting };
  /** The server has answered for this employee and leave type. */
  known: boolean;
  /** The rule that converts the application, or null when it stays as it was chosen. */
  conversion: LeaveOverrideNotice | null;
  /** What it is submitted as; null with a conversion: there is no active leave type to submit it as. */
  to: ShortNoticeSubmission | null;
  busy: boolean;
  /** One more line under a conversion, where the form has no figures that say it. */
  detail?: (to: ShortNoticeSubmission) => string | null;
  /** The leave types whose messages the area makes room for. */
  roomFor: readonly ShortNoticeType[];
}) {
  const t = useTranslations('leave');
  /** Of a working-days rule both numbers are working days, and the sentence says so (7daac043). A start date that has passed
   *  gives no notice: the server counts it below zero in calendar days, and nobody gave a negative number of days. */
  const given = (o: Pick<LeaveOverrideNotice, 'fromTypeName' | 'daysInAdvance' | 'minAdvanceDays' | 'minAdvanceDayType'>, typeName: string) =>
    t(o.minAdvanceDayType === 'working_days' ? 'override.convertNoticeWorking' : 'override.convertNotice', { typeName, days: o.minAdvanceDays ?? 0, given: Math.max(0, o.daysInAdvance ?? 0) });
  const message = (typeName: string, target: ShortNoticeSubmission | null, notice: string) => target ? (
    <Words title={t('submittedAs.title')} name={target.label}>
      <p>{t('submittedAs.why', { typeName: target.label })}</p>
      <p>{notice}</p>
      {detail?.(target) && <p>{detail(target)}</p>}
    </Words>
  ) : (
    <Words title={t('submittedAs.title')} name={t('submittedAs.none')}>
      <p>{t('errors.convertUnavailable', { typeName })}</p>
      <p>{notice}</p>
    </Words>
  );
  const rule = ({ label, shortNotice }: { label: string; shortNotice?: ShortNoticeSetting }) => shortNotice?.to
    ? t(shortNotice.workingDays ? 'submittedAs.ruleWorking' : 'submittedAs.rule', { typeName: label, days: shortNotice.days, submittedAs: shortNotice.to.label }) : null;
  const state = conversion ? (to ? 'converted' : 'unavailable') : known ? 'chosen' : 'unknown';
  return (
    <section
      data-testid="submitted-as"
      data-state={state}
      aria-busy={busy}
      className={cn('grid rounded-lg border px-3 py-2.5 text-xs text-foreground sm:col-span-2',
        conversion ? 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40' : 'border-border bg-muted/30')}
    >
      {roomFor.map(({ id, label, shortNotice: { days, workingDays, to: target } }) => (
        <div key={id} aria-hidden className="invisible [grid-area:1/1]">
          {message(label, target, given({ fromTypeName: label, minAdvanceDays: days, daysInAdvance: Math.max(0, days - 1), minAdvanceDayType: workingDays ? 'working_days' : 'calendar_days' }, label))}
        </div>
      ))}
      <div aria-live="polite" data-part="message" className={cn('min-w-0 [grid-area:1/1]', busy && 'opacity-60')}>
        {conversion ? message(chosen.label, to, given(conversion, chosen.label)) : (
          <Words title={t('submittedAs.title')} name={known ? chosen.label : DAY_DASH}>
            {rule(chosen) && <p className="text-muted-foreground">{rule(chosen)}</p>}
          </Words>
        )}
      </div>
    </section>
  );
}

function Words({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <div className="space-y-1 break-words">
      <p className="text-muted-foreground">{title}</p>
      <p className="text-sm font-semibold" data-part="name">{name}</p>
      {children}
    </div>
  );
}

/**
 * The two figures of such an application, in the place of the Pending approval and Available table: the days it takes and the
 * balance they come from, of the leave type it is submitted as. The line under each names that type, or where its days come
 * from; every line it can say has its room, so the figures change and nothing moves. A figure that is being read is a dash.
 */
export function SubmittedAsFigures({ days, available, pending, expiringSoon, chosen, to, possible, busy }: {
  /** Worded already, as every figure on the form is. */
  days: string;
  available: string;
  /** The days waiting for approval, while the application stays as it was chosen. */
  pending: string;
  /** Replacement Leave only: the credit that runs out first (3fb1a611). */
  expiringSoon?: string | null;
  chosen: string;
  /** What it is submitted as, or null while it stays as it was chosen. */
  to: ShortNoticeSubmission | null;
  /** What it can be submitted as. */
  possible: ShortNoticeSubmission | null;
  busy: boolean;
}) {
  const t = useTranslations('leave');
  const waiting = [`${t('breakdown.field.pendingApproval')}: ${pending}`, ...(expiringSoon ? [`${t('breakdown.field.expiringSoon')}: ${expiringSoon}`] : [])].join(' · ');
  const target = to ?? possible;
  const from = target && balanceLine(t, target);
  const show = to ? 'to' as const : 'chosen' as const;
  const card = (title: string, figure: string, line: ReactNode) => (
    <div className="min-w-0 rounded-lg border border-border bg-muted/30 px-3 py-2">
      <dt className="text-muted-foreground">{title}</dt>
      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{figure}</dd>
      <dd className="mt-0.5 break-words text-muted-foreground">{line}</dd>
    </div>
  );
  return (
    <dl data-testid="submitted-as-figures" aria-live="polite" aria-busy={busy} className="grid grid-cols-2 gap-2 text-xs sm:col-span-2">
      {card(t('resubmit.thisApplication'), days, <SameSpace show={show} options={[{ key: 'chosen', text: chosen }, { key: 'to', text: target?.label ?? '' }]} />)}
      {card(t('breakdown.field.available'), available, <SameSpace show={show} options={[{ key: 'chosen', text: waiting }, { key: 'to', text: from ?? waiting }]} />)}
    </dl>
  );
}

/** Where the days of a converted application come from, or null when its leave type has a balance of its own. */
export function balanceLine(t: ReturnType<typeof useTranslations<'leave'>>, to: ShortNoticeSubmission): string | null {
  return to.splits ? t('emergency.formHint') : to.takesFrom ? t('submittedAs.takesFrom', { typeName: to.label, source: to.takesFrom.label }) : null;
}

/** The names the submit button may have to say, of the leave types on the form. */
export const submissionLabels = (types: readonly { shortNotice?: ShortNoticeSetting }[]): string[] =>
  [...new Set(types.flatMap((type) => type.shortNotice?.to?.label ?? []))];

/**
 * The words of the submit button: its own, or "Submit as Emergency Leave" while the application will be submitted as that. The
 * widest of them has its room from the start, the spinner and the word it shows while sending included, so the button beside it
 * does not move. With no such leave type on the form they are the button's own words and nothing else, unless the form asks for
 * the room of the word shown while sending (`steady`, Request on Behalf, 8c6b510b).
 */
export function SubmitWords({ words, sending, submitAs, possible, steady = false }: {
  words: string;
  /** The button's `pendingLabel`: the shared button puts it, after a spinner, in the place of these words. */
  sending: string;
  submitAs: string | null;
  possible: readonly string[];
  steady?: boolean;
}) {
  const t = useTranslations('leave');
  const names = submitAs && !possible.includes(submitAs) ? [...possible, submitAs] : possible;
  if (names.length === 0 && !steady) return <>{words}</>;
  return (
    <SameSpace
      center
      show={submitAs ? `as:${submitAs}` : 'own'}
      options={[
        { key: 'own', text: words },
        { key: 'sending', text: <span className="inline-flex items-center gap-2"><span className="action-spinner" />{sending}</span> },
        ...names.map((name) => ({ key: `as:${name}`, text: t('submittedAs.submit', { typeName: name }) })),
      ]}
    />
  );
}
/** For a button with those words: on a phone a long name takes two lines. */
export const submitWordsCls = 'h-auto min-h-9 max-w-full whitespace-normal text-center monolith:h-auto monolith:min-h-11';
/** The size of a button when it is pressed. It keeps that size while it says that the application is being sent. */
export const sizeOf = (button: HTMLElement | null): { width: string; height: string } | undefined => {
  if (!button) return undefined;
  const { width, height } = getComputedStyle(button);
  return { width, height };
};
