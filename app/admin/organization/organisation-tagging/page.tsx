import {getSession} from '@/lib/session';
import {companyOrganisationRunReport} from '@/core/company-organisation';
import {OrganisationTaggingReview} from '../organisation-tagging-controls';
import {decideOrganisationAction,publishOrganisationAction,retryOrganisationPublicationAction} from '../organisation-tagging-actions';
import {ErrorBanner,pageWideCls} from '@/components/ui';
import {OrganisationTaggingWorkspace} from '../organisation-tagging-workspace';
// Narrow run review deliberately precedes any HR catalogue guard. SQL admits an exact independent checker.
export default async function OrganisationReviewPage({searchParams}:{searchParams:Promise<{runId?:string;offset?:string;error?:string}>}){
 const s=await getSession(),sp=await searchParams;
 // 347ff415: without a run this is the Group structure workspace (prepare a dated proposal, list runs), the page the Review
 // Plans "Companies left out" fixes and Rewards › Organisation & route link to. Every read and write is admitted in SQL.
 if(!sp.runId)return <div className={pageWideCls}><OrganisationTaggingWorkspace session={s}/></div>;
 if(!/^[0-9a-f-]{36}$/i.test(sp.runId))throw Error('Organisation run is unavailable.');
 const offset=Math.max(0,Number.parseInt(sp.offset??'0',10)||0),report=await companyOrganisationRunReport(s,sp.runId,offset);
 // Board 87757bca: a Publish or Retry the database refused without changing anything returns here with its message.
 return <div className={pageWideCls}><ErrorBanner message={sp.error}/><OrganisationTaggingReview report={report} offset={offset} decideAction={decideOrganisationAction} publishAction={publishOrganisationAction} retryAction={retryOrganisationPublicationAction}/></div>;
}
