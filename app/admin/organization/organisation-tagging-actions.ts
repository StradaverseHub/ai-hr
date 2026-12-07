'use server';
import {redirect} from 'next/navigation';
import {getSession} from '@/lib/session';
import {requestsClientNavigation,type ActionNavigation} from '@/lib/action-navigation';
import {prepareCompanyOrganisationRun,decideCompanyOrganisationRun,processCompanyOrganisationRun,type CompanyOrganisationRunInput} from '@/core/company-organisation';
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
export async function processOrganisationAction(form:FormData):Promise<ActionNavigation>{
 const s=await getSession(),id=uuid(form.get('runId'));await processCompanyOrganisationRun(s,id);
 return go(form,`/admin/organization/organisation-tagging?runId=${id}`);
}
