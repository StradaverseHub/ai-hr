/** Board 0bf0b3f9 — read-only "Employee data access" panel on a Role / User Group page (view and edit modes alike).
 * Presentation only: it states rules that are enforced elsewhere and has no input, no command and no write path.
 *  - Own record: always on. Own access is the login's link to its person (app.can_see_employment), not a Security
 *    Center capability, so it is constant text; field hiding stays in People › Settings › Profile Requests.
 *  - Reporting line: administrative managers and heads of department see their reports (ADR-0052); this follows the
 *    organisation structure, not the role, so it is constant text as well.
 *  - Company: the role's own grants, with their company scope, taken from the group the page already loaded. */
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {Card} from '@/components/ui';
import {roleCompanyGrants} from '@/lib/access-role-matrix';
import type {CapabilityGrant} from '@/lib/access-permission-model';

export const PROFILE_REQUESTS_HREF='/admin/settings/profile-requests';

export function EmployeeDataAccessPanel({grants,companies,capabilityLabels}:{grants:readonly CapabilityGrant[];companies:readonly {id:string;label:string}[];capabilityLabels:Readonly<Record<string,string>>}){
 const t=useTranslations('accessRoles.dataAccess'),a=useTranslations('accessConfiguration');
 const rows=roleCompanyGrants(grants).map(grant=>({key:grant.capabilityId+':'+grant.companyId,
  permission:capabilityLabels[grant.capabilityId]??a('unavailable'),
  scope:grant.companyId===null?a('allCompanies'):companies.find(row=>row.id===grant.companyId)?.label??a('unavailable')}));
 return <Card className="space-y-3 p-4 sm:p-6" aria-labelledby="employee-data-access-title" role="region">
  <div><h3 id="employee-data-access-title" className="font-semibold">{t('title')}</h3><p className="mt-1 text-sm text-muted-foreground">{t('intro')}</p></div>
  <dl className="grid gap-3 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
   <dt className="font-medium">{t('own.label')}</dt>
   <dd><p>{t('own.text')}</p><p className="mt-1 text-xs text-muted-foreground">{t('own.note')} <Link className="text-primary hover:underline" href={PROFILE_REQUESTS_HREF}>{t('own.link')}</Link></p></dd>
   <dt className="font-medium">{t('reportingLine.label')}</dt>
   <dd>{t('reportingLine.text')}</dd>
   <dt className="font-medium">{t('company.label')}</dt>
   <dd><p>{t('company.text')}</p>{rows.length
    ?<ul className="mt-1 list-disc space-y-0.5 pl-5">{rows.map(row=><li key={row.key}>{t('company.grant',{permission:row.permission,scope:row.scope})}</li>)}</ul>
    :<p className="mt-1 text-muted-foreground">{t('company.none')}</p>}</dd>
  </dl>
 </Card>;
}
