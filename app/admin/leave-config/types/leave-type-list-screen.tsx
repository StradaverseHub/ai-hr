import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { listJobGrades, listLeaveTypes } from '@/core/read';
import { healthLeaveType } from '@/core/leave-config-health-input';
import { listEligibilityRules, listEntitlementTemplates } from '@/core/entitlement-template';
import { earningNotInUse } from '@/lib/leave-earning';
import { isModuleEnabled } from '@/core/entitlements';
import { leaveConfigHealthAll, tablesReachNobody } from '@/lib/leave-config-health';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Card, ErrorBanner, Field, PageHeader, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
import { ActionButton } from '@/components/ui/action-button';
import { LeaveSettingsBackLink, leaveConfigPageHeader } from '@/components/leave-config-map';
import { AddLeaveTypeCancel } from '@/components/leave-type-add-dialog';
import { CompactBanner } from '@/components/leave/compact-banner';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { createLeaveTypeAction } from '../../actions';
import { LeaveTypeAddButton, LeaveTypeList } from './leave-type-list';

/**
 * a32e894e revision 4 — LEAVE CONFIGURATION'S FIRST SCREEN: the list of leave types. The leave types page draws it when
 * the address names no leave type, or names one that no longer exists (`notFound`).
 *
 * WHAT IT READS, AND ONLY THIS: the leave types, and the tables, benefit schemes and job grades the "Reaches nobody"
 * warning is derived from (the derivation Balance Health and the leave type's own tabs use, lib/leave-config-health.ts).
 * Four reads for the whole list, none per row; whether a leave type may be deleted, and how many applications wait, is
 * asked for one leave type when its prompt opens.
 */
export async function LeaveTypeListScreen({
  s,
  error,
  notFound,
  duplicateNow,
}: {
  s: SessionContext;
  error?: string;
  notFound?: boolean;
  /** An older `?duplicate=` link: this leave type's Duplicate prompt is open on arrival. */
  duplicateNow?: string;
}) {
  const today = todayInKualaLumpur();
  const [t, tList, header, back, types, templates, rules, grades] = await Promise.all([
    getTranslations('admin.leave'),
    getTranslations('admin.leaveTypeList'),
    leaveConfigPageHeader('leaveTypes'),
    LeaveSettingsBackLink({ current: 'leaveTypes' }),
    listLeaveTypes(s, { includeArchived: true }),
    listEntitlementTemplates(s),
    listEligibilityRules(s),
    listJobGrades(s, { includeArchived: true }),
  ]);
  const leaveCreditLive = isModuleEnabled(s, 'toil');
  // This list shows only "Reaches nobody", which a type that follows Replacement Credit never reads: nothing more is measured.
  const health = leaveConfigHealthAll({
    leaveTypes: types.map((type) => healthLeaveType(type, leaveCreditLive)),
    templates,
    rules,
    grades: grades.filter((grade) => grade.archivedAt == null).map((grade) => ({ id: grade.id, name: grade.name })),
    today,
  });
  const reachesNobody = new Set(health.filter(tablesReachNobody).map((h) => h.leaveTypeId));
  const nameOf = new Map(types.map((type) => [type.id, type.name]));
  // Active leave types first, then inactive ones, each A–Z. Ordered here, so the page is the same on the server and in
  // the browser whatever the browser's language is.
  const ordered = [...types].sort(
    (a, b) =>
      Number(!!a.archivedAt) - Number(!!b.archivedAt) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
  // r126 9861b8a4 (F48) — active leave types that allow a negative balance with no limit: the decision is half made, so it
  // is named here where every leave type is in view. Shown only when there is one. A No Balance type has no balance to pass.
  const negativeBalanceNeedsLimit = types.filter(
    (type) => type.allowNegativeBalance === true && type.maxNegativeBalance == null && !type.archivedAt && !leaveTypeHasNoBalance(type),
  );

  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={header.title}
        description={tList('subtitle')}
        actions={
          <LeaveTypeAddButton
            form={
              /* The create form of 8cc268c4, unchanged: `createLeaveTypeAction` goes on to the new type's set-up steps. */
              <form action={createLeaveTypeAction} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                {/* a32e894e Stage 1 — Paid is not asked here (it is "This leave type is unpaid" on Leave Policy); a new type starts
                    paid. No category, description or leave unit either: the database and the action fill them. */}
                <input type="hidden" name="paid" value="on" />
                {/* A refused save comes back with ?error= while the dialog is still open, so the message is shown here as
                    well: the banner of the page would be behind it. */}
                {error && (
                  <div className="col-span-full">
                    <ErrorBanner message={error} />
                  </div>
                )}
                <Field label={t('codeLabel')}>
                  <input
                    name="code"
                    required
                    placeholder={t('codePlaceholder')}
                    title={t('codeHint')}
                    className={`${inputCls} uppercase`}
                  />
                </Field>
                <Field label={t('nameLabel')}>
                  <input name="name" required placeholder={t('namePlaceholder')} className={inputCls} />
                </Field>
                <Field label={t('statusLabel')}>
                  <select name="active" defaultValue="active" className={inputCls}>
                    <option value="active">{t('statusActive')}</option>
                    <option value="inactive">{t('statusInactive')}</option>
                  </select>
                </Field>
                <div className="col-span-full mt-1 flex justify-end gap-2">
                  <AddLeaveTypeCancel>{t('cancel')}</AddLeaveTypeCancel>
                  <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
                </div>
              </form>
            }
          />
        }
      />
      <ErrorBanner message={notFound || (duplicateNow && !nameOf.has(duplicateNow)) ? tList('notFound') : error} />
      <LeaveFollowUpJobs session={s} compact />
      {negativeBalanceNeedsLimit.length > 0 && (
        <CompactBanner tone="warning" summary={`${t('negativeBalanceNeedsLimitTitle')} (${negativeBalanceNeedsLimit.length})`}>
          <Card>
            <SectionHeader title={t('negativeBalanceNeedsLimitTitle')} count={negativeBalanceNeedsLimit.length} />
            <div className="space-y-2 px-4 py-3">
              <p className="text-xs text-muted-foreground">{t('negativeBalanceNeedsLimitHelp')}</p>
              <ul className="flex flex-wrap gap-2">
                {negativeBalanceNeedsLimit.map((type) => (
                  <li key={type.id} className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground">
                    {type.name}
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        </CompactBanner>
      )}
      {/* The onboarding tour's anchor for its leave configuration step (lib/module-tours.json → leave · config). */}
      <div data-tour="leave-config">
        <LeaveTypeList
          duplicateNow={duplicateNow}
          rows={ordered.map((type) => ({
            id: type.id,
            name: type.name,
            code: type.code,
            archived: !!type.archivedAt,
            color: type.color ?? null,
            icon: type.icon ?? null,
            reachesNobody: reachesNobody.has(type.id),
            balanceSourceName: type.balanceSourceTypeId && !leaveTypeHasNoBalance(type) ? (nameOf.get(type.balanceSourceTypeId) ?? null) : null,
            earnedNotCopied: earningNotInUse(type),
          }))}
        />
      </div>
    </div>
  );
}
