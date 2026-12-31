'use client';
/**
 * dea9ee30 — AUTOMATIC ENTITLEMENT SCHEDULER, on the Basic Information tab of a leave type: whether this leave is added by itself,
 * at what hour, and for which employees.
 *
 * It is a card of the tab's one Save, like every other (tab-save.tsx, kind `schedule`): the values travel in hidden fields, so a
 * greyed field still says what is stored, and a card nobody changed is not sent. The rules are asked again by the save
 * (core/leave-type-schedule.ts); nothing here decides.
 *
 * The fields stand in the same places whether the scheduler is on or off, and the sentence that asks for an employee group has its
 * room from the start, so nothing moves under HR's hand. What the box at the end shows is what is stored, not what is being typed.
 */
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { RunStatus, recordLinkCls } from '@/components/leave/generate-run-words';
import { Switch } from '@/components/monolith/field';
import { Badge, inputCls } from '@/components/ui';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ChoiceSelect } from '@/components/ui/choice-select';
import type { LeaveTypeScheduleView } from '@/core/leave-type-schedule';
import { formatDmy } from '@/lib/date-display';
import { earningMethodKey } from '@/lib/leave-earning';
import { GENERATE_HREF, generationRunsHref } from '@/lib/leave-generation-results';
import { SCHEDULE_HOURS, scheduleHourLabel, scheduleMomentLabel } from '@/lib/leave-schedule';
import { cn } from '@/lib/utils';
import { TabCardForm } from './tab-save';

const HOURS = SCHEDULE_HOURS.map((hour) => ({ value: String(hour), label: scheduleHourLabel(hour) }));
const strong = (chunks: ReactNode) => <strong className="font-semibold text-foreground">{chunks}</strong>;

const generateLink = (chunks: ReactNode) => <Link href={GENERATE_HREF} className="font-medium text-primary underline underline-offset-4">{chunks}</Link>;

/** `method`: the leave type's earning method as stored. `annualLeave`: it is the leave type that counts as Annual Leave. */
export function AutomaticSchedulerCard({ id, method, annualLeave, schedule }: { id: string; method: string | null; annualLeave: boolean; schedule: LeaveTypeScheduleView }) {
  const t = useTranslations('admin.leaveTypeSchedule');
  const tLeave = useTranslations('admin.leave');
  // It cannot be turned on as the leave type stands. One that is still on can always be turned off.
  const blocked = schedule.enabled ? null : schedule.block;
  return (
    <Card data-testid="automatic-scheduler">
      <CardHeader className="gap-3">
        <CardTitle className="min-w-0">{t('title')}</CardTitle>
        <Badge data-testid="automatic-scheduler-state" variant={schedule.enabled ? 'success' : 'default'} className="shrink-0 normal-case">
          {t(schedule.enabled ? 'enabled' : 'disabled')}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {blocked === 'no_method' ? null : (
          <p className="text-xs text-muted-foreground">{t.rich('about', { method: tLeave(earningMethodKey(method)), strong })}</p>
        )}
        {schedule.stopped ? (
          <p data-testid="automatic-scheduler-stopped" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">
            {t(`stopped.${schedule.stopped.reason}`, { when: scheduleMomentLabel(schedule.stopped.at) })}
          </p>
        ) : null}
        {blocked ? (
          <>
            <Switch label={<span className="font-medium text-foreground">{t('enable')}</span>} checked={false} disabled readOnly className="relative" />
            <p data-testid="automatic-scheduler-blocked" className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              {t(`refused.${blocked}`)}
            </p>
          </>
        ) : (
          <ScheduleFields id={id} daily={method === 'earned_daily'} schedule={schedule} />
        )}
        {schedule.enabled || blocked ? null : (
          <p data-testid="automatic-scheduler-first-run" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">
            {t.rich('firstRun', { link: generateLink })}
            {schedule.monthlyRun ? ` ${t('monthlyRun')}` : null}
          </p>
        )}
        {/* D5: Annual Leave given up front counts a leave year that has days as opened, so days that wait for the month end would be lost. */}
        {schedule.enabled && annualLeave && method === 'earned_daily' ? (
          <p data-testid="automatic-scheduler-to-full" className="rounded-md bg-muted px-3 py-2 text-xs text-foreground">{t.rich('dailyToFull', { link: generateLink })}</p>
        ) : null}
        {schedule.enabled || schedule.last ? <ScheduleState id={id} schedule={schedule} /> : null}
      </CardContent>
    </Card>
  );
}

function ScheduleFields({ id, daily, schedule }: { id: string; daily: boolean; schedule: LeaveTypeScheduleView }) {
  const t = useTranslations('admin.leaveTypeSchedule');
  const own = useId();
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [hour, setHour] = useState(String(schedule.hour));
  const [existing, setExisting] = useState(schedule.existing);
  const [newJoiners, setNewJoiners] = useState(schedule.newJoiners);
  /** Asked for once HR has unticked the last group, or pressed Save without one: not while the scheduler is only being turned on. */
  const [asked, setAsked] = useState(false);
  const groupMissing = enabled && !existing && !newJoiners;
  const complain = asked && groupMissing;
  const from = formatDmy(schedule.newJoinersFrom);
  const groups = [
    { key: 'existing', ticked: existing, set: setExisting, name: t('existing'), who: t('existingWho', { date: from }) },
    { key: 'new-joiners', ticked: newJoiners, set: setNewJoiners, name: t('newJoiners'), who: t('newJoinersWho', { date: from }) },
  ];
  return (
    <TabCardForm
      kind="schedule"
      needsBalance={t('title')}
      className="space-y-4 rounded-lg"
      check={(changed) => {
        // Another card's Save never waits for this one: what is stored here always has a group.
        if (!changed || !groupMissing) return null;
        setAsked(true);
        return `${own}-existing`;
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="scheduleEnabled" value={enabled ? '1' : '0'} />
      <input type="hidden" name="scheduleHour" value={hour} />
      <input type="hidden" name="scheduleExisting" value={existing ? '1' : '0'} />
      <input type="hidden" name="scheduleNewJoiners" value={newJoiners ? '1' : '0'} />
      <Switch
        checked={enabled}
        onCheckedChange={setEnabled}
        aria-labelledby={`${own}-enable`}
        aria-describedby={`${own}-daily`}
        className="relative border-y border-border py-3"
        label={
          <>
            <span id={`${own}-enable`} className="block font-medium text-foreground">{t('enable')}</span>
            <span id={`${own}-daily`} className="block text-xs text-muted-foreground">{t('daily')}{daily ? ` ${t('dailyMonthEnd')}` : null}</span>
          </>
        }
      />
      <div className={cn('max-w-xs', !enabled && 'opacity-60')}>
        <label htmlFor={`${own}-hour`} className="mb-1 block text-sm font-medium text-foreground">{t('time')}</label>
        {/* Twenty-four hours: the list with a search box, which opens inside the page. LIST_ROOM_CLS (leave-type-workspace.ts) is for a
            plain <select>; around this one it would cut the open list off. Its button cuts a long choice short by itself. */}
        <ChoiceSelect
          id={`${own}-hour`}
          options={HOURS}
          value={hour}
          onChange={setHour}
          disabled={!enabled}
          aria-describedby={`${own}-hour-hint`}
          className={cn(inputCls, 'w-full')}
        />
        <p id={`${own}-hour-hint`} className="mt-1 text-xs text-muted-foreground">
          {t('timeHint', { first: scheduleHourLabel(0), last: scheduleHourLabel(23) })}
        </p>
      </div>
      <fieldset className="min-w-0 border-t border-border pt-3" aria-describedby={complain ? `${own}-group` : undefined}>
        <legend className="float-left mb-2 w-full text-sm font-medium text-foreground">{t('groups')}</legend>
        <div className={cn('clear-both space-y-3', !enabled && 'opacity-60')}>
          {groups.map((group) => (
            <label key={group.key} className={cn('flex items-start gap-3', !enabled && 'cursor-not-allowed')}>
              <input
                id={`${own}-${group.key}`}
                type="checkbox"
                checked={group.ticked}
                disabled={!enabled}
                aria-invalid={complain || undefined}
                aria-describedby={`${own}-${group.key}-who`}
                onChange={(event) => {
                  group.set(event.target.checked);
                  if (!event.target.checked) setAsked(true);
                }}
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
        <p id={`${own}-group`} role={complain ? 'alert' : undefined} aria-hidden={!complain || undefined} className={cn('mt-2 text-xs font-medium text-destructive', !complain && 'invisible')}>
          {t('refused.group')}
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
