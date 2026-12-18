import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { PolicyWizard } from '../policy-wizard';
import { POLICY_LIST_HREF, policyWizardProps } from '../wizard-props';

/**
 * 2b4ef17c — Create New Policy on a page of its own (it used to unfold under the policy list). The SAME nine-step
 * wizard, fields and checks; Save returns to the list with a confirmation, a refused save stays here with the
 * message and every typed value, and Cancel / Back go to the list without posting anything. Guarded by
 * scopedAdmin like the list (lib/permissions.ts payrollPolicy screen), and the Company choice offers only the
 * companies in the administrator's current scope.
 */
export default async function NewPayrollPolicyPage() {
  const { s, scopeIds } = await scopedAdmin();
  const t = await getTranslations('payrollPolicy');
  const props = await policyWizardProps(s, scopeIds, null);

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('wizard.createTitle')} back={{ href: POLICY_LIST_HREF, label: t('title') }} />
      {props.companies.length === 0 ? (
        <Card>
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('emptyScope')}</p>
        </Card>
      ) : (
        <PolicyWizard {...props} />
      )}
    </div>
  );
}
