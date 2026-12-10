'use server';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {publicErrorMessage} from '@/lib/public-error';
import {BULK_JOB_ALREADY_RUNNING,BulkJobError} from '@/core/bulk-job';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {prepareCompanyOrganisationRun,decideCompanyOrganisationRun,publishCompanyOrganisationRun,retryCompanyOrganisationPublication,CompanyOrganisationPublishError,type CompanyOrganisationRunInput} from '@/core/company-organisation';
import {isCalendarDate} from '@/lib/calendar-date';
// Board bdaae643 revision 2: the decision and Continue forms keep the app frame (ADR 0181 decision 4). From an
// <ActionNavigateForm> the action returns the run address; from a plain form it redirects without revalidating (every
// page that shows the structure is dynamic and read fresh on its next visit).
const go=(form:FormData,href:string):ActionNavigation=>{if(requestsClientNavigation(form))return{navigate:href};redirect(href);};
const uuid=(value:unknown)=>{if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))throw Error('Invalid organisation identity.');return value;};
export async function prepareOrganisationAction(form:FormData){
 const s=await getSession();const kind=String(form.get('kind'));const effectiveOn=String(form.get('effectiveOn'));
 if(!['mapping','restructure','retag'].includes(kind)||!isCalendarDate(effectiveOn))throw Error('Invalid organisation proposal.');
 const companyIds=form.getAll('companyId').map(uuid);if(!companyIds.length||companyIds.length>500)throw Error('Choose the companies to include.');
 const changes=kind==='retag'?[]:companyIds.map(companyId=>({companyId,businessUnitId:form.get(`bu:${companyId}`)?uuid(form.get(`bu:${companyId}`)):null,parentCompanyId:form.get(`parent:${companyId}`)?uuid(form.get(`parent:${companyId}`)):null}));
 const id=await prepareCompanyOrganisationRun(s,{kind:kind as CompanyOrganisationRunInput['kind'],effectiveOn,companyIds,changes});
 redirect(`/admin/organization/organisation-tagging?runId=${id}`);
}
export async function decideOrganisationAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession(),id=uuid(form.get('runId'));const decision=form.get('decision');if(decision!=='approve'&&decision!=='reject')throw Error('Choose an explicit decision.');
 await decideCompanyOrganisationRun(s,{id,digest:String(form.get('digest')),approve:decision==='approve',reason:String(form.get('reason')??'')});
 return go(form,`/admin/organization/organisation-tagging?runId=${id}`);
}
/** Board 87757bca: Publish and Retry failed employees return at once; the background job updates the employees and the
 * run page follows its progress. A refusal that changed nothing (no background worker, another publication still
 * running, nothing left to retry, the feature still being installed) comes back as the page's error message. */
async function refusalMessage(error:unknown){
 const t=await getTranslations('organisationTagging.publication');
 if(error instanceof CompanyOrganisationPublishError)return t(`refused.${error.code}`);
 if(error instanceof BulkJobError&&error.status===503)return t('refused.installing');
 if(error instanceof BulkJobError&&error.message===BULK_JOB_ALREADY_RUNNING)return t('refused.busy');
 return publicErrorMessage(error);
}
async function publicationCommand(form:FormData,command:(id:string)=>Promise<unknown>):Promise<ActionNavigation>{
 const id=uuid(form.get('runId')),href=`/admin/organization/organisation-tagging?runId=${id}`;
 try{await command(id);}catch(error){
  if(!(error instanceof CompanyOrganisationPublishError)&&!(error instanceof BulkJobError))throw error;
  return go(form,`${href}&error=${encodeURIComponent(await refusalMessage(error))}`);
 }
 return go(form,href);
}
export async function publishOrganisationAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession();return publicationCommand(form,id=>publishCompanyOrganisationRun(s,id));
}
export async function retryOrganisationPublicationAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession();return publicationCommand(form,id=>retryCompanyOrganisationPublication(s,id));
}
