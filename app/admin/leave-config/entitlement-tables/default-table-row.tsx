'use client';

/**
 * ef42c78b: the leave type's default table, as one row above the list: today's choice and today's save
 * (`setLeaveTypeDefaultTemplateAction`). Save waits until the choice differs from what is stored. A stored default that is
 * stopped stays in the list, named as stopped, so opening the page never looks like a change.
 */
import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { setLeaveTypeDefaultTemplateAction } from '@/app/admin/leave/entitlements/templates/actions';
import { useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import { Card, btnGhost, inputCls } from '@/components/ui';
import { SteadySubmit } from '@/components/ui/steady-submit';

export function DefaultTableRow({
  leaveTypeId,
  returnFields,
  tables,
  saved,
}: {
  leaveTypeId: string;
  /** Where the save returns to (the hidden fields every other save of this page posts). */
  returnFields: ReactNode;
  /** This leave type's tables in force today. */
  tables: readonly { lineageId: string; name: string }[];
  /** The stored default, or null. `inForce` false: every version of it is stopped or has not started. */
  saved: { lineageId: string; name: string; inForce: boolean } | null;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const stored = saved?.lineageId ?? '';
  const [choice, setChoice] = useState(stored);
  // 10581fd1 — a choice that is not saved yet: the ways out of the step ask first.
  useReportLeaveTypeUnsaved('default-table', choice === stored ? 0 : 1);
  return (
    <Card>
      <form action={setLeaveTypeDefaultTemplateAction} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4" data-testid="default-table-row">
        {returnFields}
        <input type="hidden" name="leaveTypeId" value={leaveTypeId} />
        <div className="min-w-0 basis-full sm:basis-56">
          <label htmlFor="default-entitlement-table" className="block text-sm font-medium">
            {t('defaultRow.title')}
          </label>
          <p className="text-xs text-muted-foreground">{t('defaultRow.help')}</p>
        </div>
        <select
          id="default-entitlement-table"
          className={`${inputCls} sm:w-72!`}
          name="defaultTemplateLineageId"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          data-testid="default-table-select"
        >
          <option value="">{t('defaultRow.none')}</option>
          {tables.map((x) => (
            <option key={x.lineageId} value={x.lineageId}>
              {x.name}
            </option>
          ))}
          {saved && !tables.some((x) => x.lineageId === saved.lineageId) ? (
            <option value={saved.lineageId}>{t('defaultRow.notInUse', { table: saved.name })}</option>
          ) : null}
        </select>
        <SteadySubmit className={`${btnGhost} disabled:opacity-50`} disabled={choice === stored}>
          {t('defaultTableSave')}
        </SteadySubmit>
        {/* What is stored, not what is being chosen: the sentence changes with the save. */}
        {saved?.inForce ? null : (
          <p className="text-xs text-muted-foreground sm:ml-auto" data-testid="default-table-note">
            {saved ? t('defaultRow.stopped', { table: saved.name }) : t('defaultRow.notConfigured')}
          </p>
        )}
      </form>
    </Card>
  );
}
