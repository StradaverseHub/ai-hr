import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ShiftAutoOvertimeForm } from '@/components/shift-auto-overtime-form';
import { SectionCard } from '@/components/ui/section-card';
import type { ShiftAutoOvertimeView } from '@/core/attendance-auto-overtime';
import type { AutoOvertimeRevision } from '@/lib/auto-preplanned-overtime';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { addDaysIso } from '@/lib/roster-month';
import { saveShiftAutoOvertimeAction } from './auto-overtime-actions';

/**
 * Board cd72cebb — section 5 of the shift page. A form of its own with its own save (core/attendance-auto-overtime.ts
 * saveShiftAutoOvertime), like the shift's pay settings above it, so a basic shift edit never touches it. An administrator
 * who may not save it (a shift is shared by every company) reads it. What the last background run did, whoever started it, is
 * shown below it to every administrator who may save the setting, with the plans that are theirs to withdraw.
 */
export async function AutoOvertimeSettings({ shiftId, view }: { shiftId: string; view: ShiftAutoOvertimeView }) {
  const t = await getTranslations('admin.autoOvertime');
  const today = todayInKualaLumpur();
  const { latest, inForce } = view;
  const says = (row: AutoOvertimeRevision | null) => row?.enabled ? t('stateOn', { start: row.startTime ?? '', end: row.endTime ?? '' }) : t('stateOff');
  const upcoming = latest !== null && latest.effectiveFrom > today;
  const run = view.lastRun, result = run?.result ?? null;
  return (
    <SectionCard id="auto-overtime" index={5} title={t('title')} description={t('description')} className="scroll-mt-6" bodyClassName="space-y-4">
      {latest && (
        <p className="text-sm" data-auto-overtime-state>
          {upcoming ? t('stateChanges', { now: says(inForce), next: says(latest), date: formatDmy(latest.effectiveFrom) }) : t('stateSince', { now: says(latest), date: formatDmy(latest.effectiveFrom) })}
        </p>
      )}
      {view.stopped && (
        <p role="alert" data-auto-overtime-stopped className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{t('stopped')}</p>
      )}
      {view.maySave ? (
        <ShiftAutoOvertimeForm
          key={latest?.revision ?? 0}
          action={saveShiftAutoOvertimeAction}
          shiftId={shiftId}
          enabled={latest?.enabled ?? false}
          startTime={latest?.startTime ?? ''}
          endTime={latest?.endTime ?? ''}
          effectiveFrom={upcoming ? latest.effectiveFrom : today}
          minDate={today}
          maxDate={addDaysIso(today, 366)}
          approvedOvertimeGroups={view.approvedOvertimeGroups}
          fullPlanCompanies={view.fullPlanCompanies}
        />
      ) : <p className="text-sm text-muted-foreground" data-auto-overtime-read-only>{t('readOnly')}</p>}
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>{t('noteApproval')}</li>
        <li>{t('noteSkips')}</li>
        <li>{t('noteNormalTime')}</li>
        <li>{t('noteChanges')}</li>
        <li>{t('noteRules')}</li>
      </ul>
      {(view.running || run) && (
        <div className="space-y-1 border-t border-border pt-3 text-xs text-muted-foreground" data-auto-overtime-last-run>
          {view.running && <p>{t('running')}</p>}
          {run && !result && <p className="text-destructive">{t('lastRunFailed', { date: formatDmyTime(run.finishedAt) })}</p>}
          {run && result && (
            <p>{t('lastRun', { date: formatDmyTime(run.finishedAt), scope: run.shiftOnly ? 'shift' : 'all', from: formatDmy(result.from), to: formatDmy(result.to), created: result.created, withdrawn: result.withdrawn })}</p>
          )}
          {result && (result.refused > 0 || result.failed > 0) && (
            <div className="text-destructive">
              <p>{t('lastRunRefused', { count: result.refused + result.failed })}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {result.refusals.map((row) => <li key={`${row.code}|${row.date}`}>{t('refusalRow', { employee: row.code ?? '—', date: formatDmy(row.date), reason: row.message })}</li>)}
              </ul>
            </div>
          )}
          {result && result.outdated > 0 && (
            <div className="text-destructive" data-auto-overtime-outdated>
              <p>{t('outdated', { count: result.outdated })}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {result.outdatedPlans.map((row) => (
                  <li key={row.id}>
                    <Link href={`/attendance/application-history/${row.id}`} className="underline">
                      {t('outdatedRow', { employee: row.code ?? '—', date: formatDmy(row.date), state: row.approved ? 'approved' : 'waiting', cause: row.cause })}
                    </Link>
                  </li>
                ))}
              </ul>
              {result.outdated > result.outdatedPlans.length && <p className="mt-1">{t('outdatedMore', { shown: result.outdatedPlans.length, count: result.outdated })}</p>}
              <p className="mt-1">{t('outdatedHow')}</p>
              <p className="mt-1">{t('outdatedAhead')}</p>
              <p className="mt-1">{t('outdatedPast')}</p>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
