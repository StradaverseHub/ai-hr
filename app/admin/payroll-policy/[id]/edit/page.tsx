import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { scopedAdmin } from '@/lib/scope';
import { getPolicy } from '@/core/payroll-policy';
import { PageHeader, pageWideCls } from '@/components/ui';
import { PolicyWizard } from '../../policy-wizard';
import { POLICY_LIST_HREF, isPolicyId, policyWizardProps } from '../../wizard-props';

/**
 * 2b4ef17c — Edit Policy on a page of its own (it used to unfold under the policy list). The policy is read by
 * its id and shown only when its company is in the administrator's current scope; any other id (malformed,
 * another tenant's, or a company outside the scope) is "not found", never an empty form. The SAME nine-step
 * wizard, prefilled from the stored policy; Save updates that one policy (updatePolicyAction is keyed on the
 * id and never inserts) and returns to the list with a confirmation.
 */
export default async function EditPayrollPolicyPage({ params }: { params: Promise<{ id: string }> }) {
  const { s, scopeIds } = await scopedAdmin();
  const { id } = await params;
  if (!isPolicyId(id)) notFound();
  const policy = await getPolicy(s, id);
  if (!policy || !scopeIds.includes(policy.companyId)) notFound();
  const t = await getTranslations('payrollPolicy');
  const props = await policyWizardProps(s, scopeIds, policy);

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('wizard.editTitle', { name: policy.name })} back={{ href: POLICY_LIST_HREF, label: t('title') }} />
      <PolicyWizard key={policy.id} {...props} />
    </div>
  );
}
