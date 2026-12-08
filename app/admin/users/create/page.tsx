import {getTranslations} from 'next-intl/server';
import {requireGroupAdministration} from '@/lib/security-center-authz';
import {internalSelected} from '@/lib/internal-auth/config';
import {keycloakSelected} from '@/lib/identity/config';
import {manualIdentityErrorCodes} from '@/lib/identity/manual-model';
import {ErrorBanner} from '@/components/ui';
import {readAccountAccessReasons} from '@/core/account-management';
import {loadUsersData,ROLES} from '../data';
import {ManualAccountSetup} from '../manual-setup';
import {SecurityPageHeader} from '../security-page';
export default async function CreateLoginPage({searchParams}:{searchParams:Promise<{activate?:string;manualError?:string;manualSuccess?:string}>}){
 const s=await requireGroupAdministration(),params=await searchParams,t=await getTranslations('admin.users'),center=await getTranslations('securityCenter');
 const {peopleOptions,companies,manualEnrollments,pendingEmployees,rows}=await loadUsersData(s);
 // Board b390f05c: "Create sign-in account" on an account page opens this form with that person chosen. Besides a person
 // still waiting for a login, that is a person whose login row exists but never got a sign-in identity, when
 // app.manual_identity_target would admit them (migration 8750 mirrors it). The administrator still enters the username
 // and email and confirms whose account it is; nothing is linked by matching email.
 let selectedPerson:{id:string;name:string|null;email:string|null}|undefined=pendingEmployees.find(p=>p.id===params.activate);
 const login=!selectedPerson&&params.activate?rows.find(r=>r.status==='active'&&r.appUserId&&r.personId?.toLowerCase()===params.activate!.toLowerCase()):undefined;
 if(login?.appUserId&&login.personId){
  const access=(await readAccountAccessReasons(s,[login.appUserId]))[login.appUserId.toLowerCase()];
  if(access?.reason==='no_login'&&access.canCreate)selectedPerson={id:login.personId,name:login.name,email:login.email};
 }
 const error=manualIdentityErrorCodes.find(code=>code===params.manualError);
 return <div className="mx-auto max-w-5xl space-y-6"><SecurityPageHeader title={center('create.title')}/>
  {error&&<div role="alert"><ErrorBanner message={t(`manual.errors.${error}`)}/></div>}
  {['created','cancelled'].includes(params.manualSuccess??'')&&<p role="status" className="rounded-lg border border-border p-4 text-sm">{t(`manual.success.${params.manualSuccess as 'created'|'cancelled'}`)}</p>}
  <ManualAccountSetup hideHeading available={keycloakSelected()||internalSelected()} people={peopleOptions} companies={companies} roles={ROLES.map(value=>({value,label:t(`role.${value}`)}))} pending={manualEnrollments} selectedPerson={selectedPerson}/>
 </div>;
}
