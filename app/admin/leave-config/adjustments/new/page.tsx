import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { readPastedEmployeesAction, searchEmployeePicksAction } from '@/app/admin/leave-config/employee-picker-actions';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { AdjustmentForm } from '@/components/leave/adjustment-form';
import { PageHeader } from '@/components/ui';
import { listBusinessUnits, listCostCenters, listPositions } from '@/core/admin';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { isReplacementLeaveType } from '@/core/ess-view';
import { listLocationChoices } from '@/core/location';
import { buildOrgCriteriaSections } from '@/core/org-criteria-form';
import { listAllProfileOptions } from '@/core/profile-options';
import { listCompanies, listDepartments, listJobGrades, listLeaveTypes } from '@/core/read';
import { requireAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { ADJUSTMENTS_HREF, adjustmentForOf } from '@/lib/leave-adjustment-list';
import { readEmployeePicks } from '@/packs/leave/service';
import {
  applyLeaveAdjustmentAction,
  getAdjustmentReviewAction,
  listAdjustmentAudienceAction,
  previewLeaveAdjustmentAction,
} from '../../../leave/adjustments/actions';

/**
 * 864b2f2d — ADD ADJUSTMENT (`/admin/leave-config/adjustments/new`): the four steps of components/leave/adjustment-form.tsx
 * as a page of their own.
 *
 * ⚠️ THE CRITERIA FIELD NAMES ARE A CONTRACT, not labels: each must be one core/org-criteria.ts reads, or the control
 * renders, posts and narrows nobody. They come from the builder every criteria screen shares, never from here.
 *
 * NO EMPLOYEE LIST IS READ HERE. Picking people one by one asks the server a page at a time, and so does a pasted list. A link that
 * names one employee (470dbc9d, `adjustmentForHref`) has that one read, under this administrator's own company access.
 *
 * SERVER COMPONENT: the form receives plain data and server actions, never a function (r124).
 */
export default async function NewLeaveAdjustmentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireAdmin();
  const asked = adjustmentForOf(await searchParams);
  const [t, tLeave, tNav, tOrg, tEmploymentType, tCrit] = await Promise.all([
    getTranslations('admin.leaveAdjustments'),
    getTranslations('admin.leave'),
    getTranslations('nav'),
    // Each label set already ships in six locales, so it is read where it lives (r127).
    getTranslations('admin.profileOptions.category'),
    getTranslations('people.wizard.employmentType'),
    getTranslations('admin.leave.adjustmentsCriteria'),
  ]);
  const [types, companies, departments, profileOptions, grades, positions, costCenters, businessUnits, locations, employees] = await Promise.all([
    listLeaveTypes(s, { includeArchived: false }),
    listCompanies(s),
    listDepartments(s),
    listAllProfileOptions(s),
    listJobGrades(s),
    listPositions(s),
    listCostCenters(s),
    listBusinessUnits(s),
    listLocationChoices(s),
    // Read as this administrator: somebody they may not choose is not there, and an address that names nobody reads nothing.
    readEmployeePicks(s, asked.employmentId ? [asked.employmentId] : []),
  ]);

  // 3fb1a611 — Replacement Leave leaves this screen ONLY while the tenant's Leave Credit register is live (the paid `toil`
  // module): every day of it is then a credit with a date worked and an expiry, and the service refuses it here. Without the
  // module the Leave Credit screen offers nothing, so the type stays. The quiet form of the check: an entitlement incident
  // offers the type rather than failing the page.
  const leaveCreditLive = isModuleEnabledOrFalse(s, 'toil');
  const leftToLeaveCredit = (x: (typeof types)[number]) => leaveCreditLive && isReplacementLeaveType(x);
  const hasReplacementType = types.some(leftToLeaveCredit);
  const offered = types.filter((x) => !leftToLeaveCredit(x)).map((x) => ({ value: x.id, label: x.name }));

  return (
    <div className="space-y-6">
      <PageHeader title={t('add')} back={{ href: ADJUSTMENTS_HREF, label: tNav('leaveAdjustments') }} />
      <AdjustmentForm
        actions={{
          apply: applyLeaveAdjustmentAction,
          preview: previewLeaveAdjustmentAction,
          audience: listAdjustmentAudienceAction,
          review: getAdjustmentReviewAction,
          searchEmployees: searchEmployeePicksAction,
          readPasted: readPastedEmployeesAction,
        }}
        today={todayInKualaLumpur()}
        leaveTypes={offered}
        chosen={{ leaveTypeIds: offered.filter((x) => x.value === asked.leaveTypeId).map((x) => x.value), employees }}
        leaveTypeNote={
          hasReplacementType ? (
            <p className="text-sm text-muted-foreground" data-testid="adjustments-replacement-note">
              {tLeave('adjustmentsReplacementNote')}{' '}
              <Link href={leaveConfigScreenHref('leaveCredit')} className="font-medium text-primary hover:underline">
                {tNav('leaveCredit')} →
              </Link>
            </p>
          ) : undefined
        }
        criteriaSections={buildOrgCriteriaSections(
          { companies, departments, grades, positions, costCenters, businessUnits, locations, profileOptions },
          { crit: tCrit, org: tOrg, employmentType: tEmploymentType },
        )}
      />
    </div>
  );
}
