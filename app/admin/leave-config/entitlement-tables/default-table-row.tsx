'use client';

/**
 * ef42c78b: the leave type's default table, as one row above the list. 10581fd1: a card of the leave type's one Save, with no Save of
 * its own; it posts what its own save (`setLeaveTypeDefaultTemplateAction`) posted. A stored default that is stopped stays in the
 * list, named as stopped, so opening the page never looks like a change.
 */
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { setLeaveTypeDefaultTemplateAction } from '@/app/admin/leave/entitlements/templates/actions';
import { Card, inputCls } from '@/components/ui';
import { SavedAtTheTop, TabCardForm, useRequestSave } from '../types/tab-save';

export function DefaultTableRow({
  leaveTypeId,
  returnFields,
  tables,
  saved,
}: {
  leaveTypeId: string;
  /** The hidden fields every save of this page posts. */
  returnFields: ReactNode;
  /** This leave type's tables in force today. */
  tables: readonly { lineageId: string; name: string }[];
  /** The stored default, or null. `inForce` false: every version of it is stopped or has not started. */
  saved: { lineageId: string; name: string; inForce: boolean } | null;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const requestSave = useRequestSave();
  return (
    <Card>
      <TabCardForm
        kind="defaultTable"
        needsBalance={t('defaultRow.title')}
        action={setLeaveTypeDefaultTemplateAction}
        className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[inherit] p-4"
        data-testid="default-table-row"
      >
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
          defaultValue={saved?.lineageId ?? ''}
          onKeyDown={(event) => {
            // D5 — a browser sends a form from its list box too when it has a Save of its own; this one asks the bar.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || !requestSave) return;
            event.preventDefault();
            requestSave();
          }}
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
        <SavedAtTheTop />
        {/* What is stored, not what is being chosen: the sentence changes with the save. */}
        {saved?.inForce ? null : (
          <p className="text-xs text-muted-foreground sm:ml-auto" data-testid="default-table-note">
            {saved ? t('defaultRow.stopped', { table: saved.name }) : t('defaultRow.notConfigured')}
          </p>
        )}
      </TabCardForm>
    </Card>
  );
}
