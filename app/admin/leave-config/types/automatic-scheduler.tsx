'use client';
/**
 * dea9ee30 — AUTOMATIC ENTITLEMENT SCHEDULER of a leave type: whether this leave is added by itself, at what hour, and for which
 * employees. 80f9d462: it stands on Leave Policy beside Earning Method, with Allow proration in it (allow-proration.tsx).
 *
 * IT IS OPTIONAL AND NEVER STOPS SAVE. On without an employee group is saved as off, and a line at the groups says so. When the Leave
 * Cycle or Earning Method chosen on the page cannot have a schedule, the fields are grey, the reason stands under the switch, and what
 * is stored is posted, so nothing of this card is sent; the save of the other setting turns the schedule off by itself.
 *
 * It is a card of the tab's one Save, like every other (tab-save.tsx, kind `schedule`): the values travel in hidden fields, so a
 * greyed field still says what is stored, and a card nobody changed is not sent. The rules are asked again by the save
 * (core/leave-type-schedule.ts); nothing here decides.
 *
 * The fields stand in the same places whether the scheduler is on, off or grey, and the lines that come and go have their room from
 * the start, so nothing moves under HR's hand. What the box at the end shows is what is stored, not what is being typed.
 */
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { RunStatus, recordLinkCls } from '@/components/leave/generate-run-words';
import { Switch } from '@/components/monolith/field';
import { Badge, inputCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import type { LeaveTypeProrationView } from '@/core/leave-type-proration';
import type { LeaveTypeScheduleView } from '@/core/leave-type-schedule';
import { formatDmy } from '@/lib/date-display';
import { GENERATE_HREF, generationRunsHref } from '@/lib/leave-generation-results';
import type { ProrationBlock } from '@/lib/leave-proration';
import { SCHEDULE_HOURS, scheduleHourLabel, scheduleMomentLabel, type ScheduleBlock } from '@/lib/leave-schedule';
import { cn } from '@/lib/utils';
import { AllowProration } from './allow-proration';
import { OneOf, PolicyBox } from './policy-box';
import { TabCardForm } from './tab-save';

const HOURS = SCHEDULE_HOURS.map((hour) => ({ value: String(hour), label: scheduleHourLabel(hour) }));
const strong = (chunks: ReactNode) => <strong className="font-semibold text-foreground">{chunks}</strong>;

const generateLink = (chunks: ReactNode) => <Link href={GENERATE_HREF} className="font-medium text-primary underline underline-offset-4">{chunks}</Link>;

export function AutomaticSchedulerCard({
  id,
  placeId,
  schedule,
  blockNow,
  daily,
  annualDaily,
  proration,
  prorationBlocks,
  onJoiners,
  className,
}: {
  id: string;
  /** The anchor a link opens (`LEAVE_POLICY_PLACES`). */
  placeId: string;
  schedule: LeaveTypeScheduleView;
  /** Why it cannot be on a schedule with what is chosen on the page now, saved or not (`scheduleBlockOnPage`). */
  blockNow: ScheduleBlock | null;
  /** Daily Accrual is chosen on the page. */
  daily: boolean;
  /** It is the leave type that counts as Annual Leave, and Daily Accrual is saved. */
  annualDaily: boolean;
  proration: LeaveTypeProrationView | null;
  prorationBlocks: { joiners: ProrationBlock | null; leavers: ProrationBlock | null };
  onJoiners: (ticked: boolean) => void;
  className?: string;
}) {
  const t = useTranslations('admin.leaveTypeSchedule');
  const tRules = useTranslations('admin.leaveConfigTypes.step1Rules');
  // One that is still on although the leave type cannot have it, as saved, can always be turned off.
  const blocked = schedule.enabled && blockNow === schedule.block ? null : blockNow;
  // The line about the first run is not for a leave type that is saved as one that cannot have a schedule. 2bea4d8e: when a Save makes it
  // one, the room of the line stays as long as the page is open, so the Save moves nothing below it.
  const hasFirstRun = !schedule.enabled && (schedule.block === null || blocked === null);
  const [onOpening] = useState({ hasFirstRun, monthlyRun: schedule.monthlyRun });
  return (
    <PolicyBox
      id={placeId}
      testId="automatic-scheduler"
      title={t('title')}
      hint={t.rich('about', { strong })}
      aside={
        <>
          <span>{tRules('optional')}</span>
          <Badge data-testid="automatic-scheduler-state" variant={schedule.enabled ? 'success' : 'default'} className="normal-case">
            {t(schedule.enabled ? 'enabled' : 'disabled')}
          </Badge>
        </>
      }
      className={cn('space-y-4', className)}
    >
      {schedule.stopped ? (
        <p data-testid="automatic-scheduler-stopped" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">
          {t(`stopped.${schedule.stopped.reason}`, { when: scheduleMomentLabel(schedule.stopped.at) })}
        </p>
      ) : null}
      {/* Each form is keyed on what is stored for it, so a saved one starts clean and the other keeps what HR chose. */}
      <ScheduleFields
        key={[schedule.enabled, schedule.hour, schedule.existing, schedule.newJoiners].join()}
        id={id}
        daily={daily}
        blocked={blocked}
        schedule={schedule}
      />
      {proration ? (
        <AllowProration key={[proration.joiners, proration.leavers].join()} id={id} stored={proration} blocks={prorationBlocks} onJoiners={onJoiners} />
      ) : null}
      {/* Last of what can come and go with a choice, so nothing above it moves. */}
      {hasFirstRun || (onOpening.hasFirstRun && !schedule.enabled) ? (
        <p
          data-testid={blocked ? undefined : 'automatic-scheduler-first-run'}
          aria-hidden={blocked ? true : undefined}
          className={cn('rounded-md bg-muted px-3 py-2 text-xs text-foreground', blocked && 'invisible')}
        >
          {t.rich('firstRun', { link: generateLink })}
          {(hasFirstRun ? schedule : onOpening).monthlyRun ? ` ${t('monthlyRun')}` : null}
        </p>
      ) : null}
      {/* D5: Annual Leave given up front counts a leave year that has days as opened, so days that wait for the month end would be lost. */}
      {schedule.enabled && annualDaily ? (
        <p data-testid="automatic-scheduler-to-full" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">{t.rich('dailyToFull', { link: generateLink })}</p>
      ) : null}
      {schedule.enabled || schedule.last ? <ScheduleState id={id} schedule={schedule} /> : null}
    </PolicyBox>
  );
}

function ScheduleFields({ id, daily, blocked, schedule }: { id: string; daily: boolean; blocked: ScheduleBlock | null; schedule: LeaveTypeScheduleView }) {
  const t = useTranslations('admin.leaveTypeSchedule');
  const own = useId();
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [hour, setHour] = useState(String(schedule.hour));
  const [existing, setExisting] = useState(schedule.existing);
  const [newJoiners, setNewJoiners] = useState(schedule.newJoiners);
  const noGroup = enabled && !existing && !newJoiners;
  const on = enabled && blocked === null;
  const posted = blocked ? { ...schedule, hour: String(schedule.hour) } : { enabled: enabled && !noGroup, hour, existing, newJoiners };
  const from = formatDmy(schedule.newJoinersFrom);
  const groups = [
    { key: 'existing', ticked: existing, set: setExisting, name: t('existing'), who: t('existingWho', { date: from }) },
    { key: 'new-joiners', ticked: newJoiners, set: setNewJoiners, name: t('newJoiners'), who: t('newJoinersWho', { date: from }) },
  ];
  const runs = [t('daily'), `${t('daily')} ${t('dailyMonthEnd')}`];
  const reasons = [t('refused.event'), t('refused.no_method')];
  return (
    <TabCardForm kind="schedule" needsBalance={t('title')} className="space-y-4 rounded-lg">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="scheduleEnabled" value={posted.enabled ? '1' : '0'} />
      <input type="hidden" name="scheduleHour" value={posted.hour} />
      <input type="hidden" name="scheduleExisting" value={posted.existing ? '1' : '0'} />
      <input type="hidden" name="scheduleNewJoiners" value={posted.newJoiners ? '1' : '0'} />
      <div className="border-y border-border pt-1 pb-3">
        <Switch
          checked={on}
          disabled={blocked !== null}
          onCheckedChange={setEnabled}
          aria-describedby={`${own}-daily`}
          className="relative"
          label={<span className="font-medium text-foreground">{t('enable')}</span>}
        />
        {/* Not part of the switch, whose words are pale while it cannot be used: the reason must be easy to read. */}
        <p
          id={`${own}-daily`}
          data-testid={blocked ? 'automatic-scheduler-blocked' : undefined}
          className={cn('text-xs', blocked ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground')}
        >
          <OneOf lines={[...runs, ...reasons]} shown={blocked ? t(`refused.${blocked}`) : runs[daily ? 1 : 0]!} />
        </p>
      </div>
      <div className={cn('max-w-xs', !on && 'opacity-60')}>
        <label htmlFor={`${own}-hour`} className="mb-1 block text-sm font-medium text-foreground">{t('time')}</label>
        {/* Twenty-four hours: the list with a search box, which opens inside the page. LIST_ROOM_CLS (leave-type-workspace.ts) is for a
            plain <select>; around this one it would cut the open list off. Its button cuts a long choice short by itself. */}
        <ChoiceSelect
          id={`${own}-hour`}
          options={HOURS}
          value={hour}
          onChange={setHour}
          disabled={!on}
          aria-describedby={`${own}-hour-hint`}
          className={cn(inputCls, 'w-full')}
        />
        <p id={`${own}-hour-hint`} className="mt-1 text-xs text-muted-foreground">
          {t('timeHint', { first: scheduleHourLabel(0), last: scheduleHourLabel(23) })}
        </p>
      </div>
      <fieldset className="min-w-0 border-t border-border pt-3" aria-describedby={on && noGroup ? `${own}-group` : undefined}>
        <legend className="float-left mb-2 w-full text-sm font-medium text-foreground">{t('groups')}</legend>
        <div className={cn('clear-both space-y-3', !on && 'opacity-60')}>
          {groups.map((group) => (
            <label key={group.key} className={cn('flex items-start gap-3', !on && 'cursor-not-allowed')}>
              <input
                id={`${own}-${group.key}`}
                type="checkbox"
                checked={group.ticked}
                disabled={!on}
                aria-describedby={`${own}-${group.key}-who`}
                onChange={(event) => group.set(event.target.checked)}
                className="mt-0.5 size-4 shrink-0 rounded border-border"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{group.name}</span>
                <span id={`${own}-${group.key}-who`} className="block text-xs text-muted-foreground">{group.who}</span>
              </span>
            </label>
          ))}
        </div>
        {/* Its room is kept from the start, so the fields and everything under them stay where they are when it is said. */}
        <p
          id={`${own}-group`}
          role={on && noGroup ? 'status' : undefined}
          aria-hidden={on && noGroup ? undefined : true}
          className={cn('mt-2 text-xs font-medium text-amber-800 dark:text-amber-300', !(on && noGroup) && 'invisible')}
        >
          {t('noGroup')}
        </p>
      </fieldset>
    </TabCardForm>
  );
}

/** What is stored, when it ran last and when it runs next. */
function ScheduleState({ id, schedule }: { id: string; schedule: LeaveTypeScheduleView }) {
  const t = useTranslations('admin.leaveTypeSchedule');
  const { last } = schedule;
  const rows: { key: string; name: string; value: ReactNode }[] = [
    { key: 'status', name: t('status'), value: <span className="font-medium">{t(schedule.enabled ? 'enabled' : 'disabled')}</span> },
    {
      key: 'last',
      name: t('last'),
      value: last ? (
        <>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular-nums">{scheduleMomentLabel(last.at)}</span>
            <RunStatus run={last} />
          </span>
          {last.added === null || last.failed === null ? null : (
            <span className="block text-xs text-muted-foreground">{t('result', { added: last.added, failed: last.failed })}</span>
          )}
        </>
      ) : (
        t('never')
      ),
    },
    {
      key: 'next',
      name: t('next'),
      value: schedule.next ? (
        <span className="tabular-nums">{scheduleMomentLabel(schedule.next)}</span>
      ) : schedule.enabled ? (
        <span role="note" className="font-medium text-amber-800 dark:text-amber-300">{t('notRunning')}</span>
      ) : (
        '–'
      ),
    },
  ];
  return (
    <div data-testid="automatic-scheduler-status" className="space-y-3 rounded-lg bg-muted p-4 text-sm">
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div key={row.key} data-row={row.key} className="grid gap-x-4 gap-y-0.5 py-2 first:pt-0 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <dt className="text-muted-foreground">{row.name}</dt>
            <dd className="min-w-0 text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      <Link href={generationRunsHref({ executionType: 'scheduler', leaveTypeId: id })} className={recordLinkCls}>
        {t('records')}
      </Link>
    </div>
  );
}
