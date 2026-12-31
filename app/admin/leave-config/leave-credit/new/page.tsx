import { getLocale, getTranslations } from 'next-intl/server';
import { LeaveCreditGrantForm } from '@/components/leave/leave-credit-grant-form';
import { Card, PageHeader } from '@/components/ui';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { pickReplacementLeaveType } from '@/core/ess-view';
import { listCompanies, listEmployees, listLeaveTypes } from '@/core/read';
import { requireAdmin } from '@/lib/authz';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { REPLACEMENT_CREDIT_HREF } from '@/lib/leave-credit-grant';
import { getScopeIds } from '@/lib/scope';
import { replacementCreditDaysFrom } from '@/packs/leave/service';
import {
  grantLeaveCreditRowsAction,
  leaveCreditGrantClaimReviewAction,
  leaveCreditGrantContextAction,
  leaveCreditGrantDayFactsAction,
  readReplacementCreditAttendanceAction,
  readReplacementCreditDatesAction,
  readReplacementCreditDayAction,
} from '../actions';

/**
 * 3f49a779 — ADD REPLACEMENT CREDIT (`/admin/leave-config/leave-credit/new`), a page of its own: until then a pop-up over the
 * list. Without the `toil` module it shows the list's own notice and no form, also while credits are being wound down: a new
 * credit is what the module sells, and the service refuses one whatever this page renders.
 *
 * SERVER COMPONENT: the form receives plain data and server actions, never a function (r124). Everything about one employee or
 * one date is read when HR picks it.
 */
export default async function AddReplacementCreditPage() {
  const s = await requireAdmin();
  const [t, tNav, locale] = await Promise.all([getTranslations('admin.leaveCredit'), getTranslations('nav'), getLocale()]);
  const header = (
    <PageHeader title={t('add.title')} description={t('add.descriptionRows')} back={{ href: REPLACEMENT_CREDIT_HREF, label: tNav('leaveCredit') }} />
  );
  if (!isModuleEnabledOrFalse(s, 'toil'))
    return (
      <div className="space-y-6">
        {header}
        <Card className="p-4" data-testid="leave-credit-module-off">
          <h2 className="text-sm font-semibold text-foreground">{t('moduleOffTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('moduleOffBody')}</p>
        </Card>
      </div>
    );

  const companies = await listCompanies(s);
  const scopeIds = await getScopeIds(companies.map((c) => c.id));
  const visibleIds = companies.filter((c) => scopeIds.includes(c.id)).map((c) => c.id);
  const [employees, leaveTypes] = await Promise.all([listEmployees(s, visibleIds), listLeaveTypes(s, { locale, includeArchived: false })]);
  // r406 — the tenant's OWN name for its Replacement Leave type, as the employee's form prints it. A tenant with none yet still
  // gets the form: the grant creates the type on first use (`ensureReplacementLeaveType`), so the fixed label stands in and
  // nothing posts an id.
  const type = pickReplacementLeaveType(leaveTypes);

  return (
    <div className="space-y-6">
      {header}
      <LeaveCreditGrantForm
        employees={employees
          .map((e) => ({ id: e.employmentId, name: e.name, code: e.employeeCode, company: e.company }))
          .sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name))}
        today={todayInKualaLumpur()}
        replacementType={type ? { id: type.id, name: type.name } : { id: '', name: t('add.leaveTypeValue') }}
        daysByHr={replacementCreditDaysFrom(s) === 'hr' ? { datesAction: readReplacementCreditDatesAction } : undefined}
        actions={{
          save: grantLeaveCreditRowsAction,
          context: leaveCreditGrantContextAction,
          day: readReplacementCreditDayAction,
          dayFacts: leaveCreditGrantDayFactsAction,
          claimReview: leaveCreditGrantClaimReviewAction,
          records: readReplacementCreditAttendanceAction,
        }}
      />
    </div>
  );
}
