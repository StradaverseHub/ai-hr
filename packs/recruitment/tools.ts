/**
 * The Recruitment pack's tool contracts (AI-native rebuild, phase 3 slice P3-2 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Two reads of the employee referral pages, My referrals (/me/referrals), through the owners those pages render:
 *  - recruitment.own_referrals wraps `myReferrals` (/me/referrals/mine): the people the caller referred, each as the job,
 *    the day, the coarse status a referrer may see (in review, interviewing, offer, hired, not progressing, removed) and
 *    where its referral reward stands;
 *  - recruitment.referral_jobs wraps `referralPortal` (/me/referrals): the Open jobs HR put on the referral portal in the
 *    companies where the caller may refer, each as the job, its employment and recruitment type and whether it carries a
 *    reward.
 * Both owners answer as the caller through the database's own definer functions (5857: app.recruitment_my_referrals,
 * app.recruitment_referral_portal, app.recruitment_referral_eligible), which check the caller's own active employment
 * and return only what the referrer may see. This file adds no access rule and no query.
 *
 * Candidates are outside people. Their name is held (`minimum`, a `name` field: always a placeholder the person sees
 * restored), and nothing else of theirs is read: the owner returns no e-mail, phone, resume, reason or HR note. Job
 * titles are company wording, held for the sensitive-label screen. Never sent: record ids, job numbers, the company,
 * the work location, grades and description HR typed, and every reward amount, currency and pay month.
 *
 * The recruiter's and hiring manager's pages (/recruitment) stay pending: their one menu row is shown by Recruitment
 * administration or by a job-team, interview or approval assignment the menu looks up, which no menu area for tools can
 * express yet.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {z} from 'zod';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {
 JOB_EMPLOYMENT_TYPES,MY_REWARD_STATES,RECRUITMENT_TYPES,REFERRAL_STATUSES,myReferrals,referralPortal,
 type MyReferralRow,type ReferralPortalJob,
} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

/** The most referrals recruitment.own_referrals lists, newest first. */
export const OWN_REFERRALS_MAX=50;
/** The most portal jobs recruitment.referral_jobs lists, in the portal's own order. */
export const REFERRAL_JOBS_MAX=50;
/** Where a referral's reward stands for the referrer: one of the owner's states, or `none` when the job carried no reward. */
export const REFERRAL_REWARD_STATES=Object.freeze(['none',...MY_REWARD_STATES] as const);

const textOf=(value:unknown):string=>typeof value==='string'?value:'';
/** The Kuala Lumpur calendar day of an instant, by the HR date owner; null when it is not a time. */
function hrDayOf(value:unknown):string|null{
 if(typeof value!=='string')return null;
 const at=new Date(value);
 return Number.isNaN(at.getTime())?null:todayInKualaLumpur(at);
}

/** The caller's referrals, as recruitment.own_referrals describes them. */
export function ownReferrals(rows:readonly MyReferralRow[]){
 return {
  referrals:rows.slice(0,OWN_REFERRALS_MAX).map(row=>({candidate:row.candidateName,job:textOf(row.jobTitle),referredOn:hrDayOf(row.referredAt),
   status:row.status,reward:row.reward?.state??'none'})),
  moreReferrals:rows.length>OWN_REFERRALS_MAX,
 };
}

/** The caller's referral portal, as recruitment.referral_jobs describes it. */
export function referralJobs(portal:Readonly<{eligible:boolean;jobs:readonly ReferralPortalJob[]}>){
 const jobs=portal.eligible?portal.jobs:[];
 return {
  eligible:portal.eligible===true,
  jobs:jobs.slice(0,REFERRAL_JOBS_MAX).map(job=>({title:textOf(job.title),employmentType:job.employmentType,recruitmentType:job.recruitmentType,
   hasReward:job.reward!==null})),
  moreJobs:jobs.length>REFERRAL_JOBS_MAX,
 };
}

const ownReferralsTool=defineTool({
 name:'recruitment.own_referrals',pack:'recruitment',effect:'read',
 purpose:'The people the caller referred for a job, newest first, at most fifty: the job, the day, where the application stands for a referrer (in review, interviewing, offer, hired, not progressing, removed) and where the referral reward stands. No contact detail, amount or number.',
 owner:'packs/recruitment/service.ts#myReferrals',ownerFunction:myReferrals,
 input:z.strictObject({}),
 call:async(owner,ctx)=>ownReferrals(await owner(ctx)),
 output:{shape:'object',audience:'visible_scope',fields:[
  f('referrals','list','full','The caller\'s referrals, newest first.',{of:[
   f('candidate','name','minimum','The person referred, as the caller entered the name; none once their data was removed.'),
   f('job','label','minimum','The job, as the company names it.',{screen:'sensitive_label'}),
   f('referredOn','date','minimum','The day the caller referred them.'),
   f('status','enum','full','Where the application stands, as a referrer may see it.',{values:REFERRAL_STATUSES}),
   f('reward','enum','full','Where the referral reward stands, or none when the job carried no reward.',{values:REFERRAL_REWARD_STATES})]}),
  f('moreReferrals','boolean','full','Whether the caller has more referrals than are listed.')]},
});

const referralJobsTool=defineTool({
 name:'recruitment.referral_jobs',pack:'recruitment',effect:'read',
 purpose:'The open jobs HR put on the referral portal where the caller may refer someone, at most fifty: the job, its employment and recruitment type, and whether it carries a referral reward. No amount, number or company.',
 owner:'packs/recruitment/service.ts#referralPortal',ownerFunction:referralPortal,
 input:z.strictObject({}),
 call:async(owner,ctx)=>referralJobs(await owner(ctx)),
 output:{shape:'object',audience:'self',fields:[
  f('eligible','boolean','full','Whether the caller may refer anyone: an active employment in a company with Recruitment.'),
  f('jobs','list','full','The jobs on the caller\'s referral portal.',{of:[
   f('title','label','minimum','The job, as the company names it.',{screen:'sensitive_label'}),
   f('employmentType','enum','full','Full time, part time, contract or internship.',{values:JOB_EMPLOYMENT_TYPES}),
   f('recruitmentType','enum','full','Budgeted, unbudgeted or a replacement.',{values:RECRUITMENT_TYPES}),
   f('hasReward','boolean','full','Whether a hire through a referral to this job earns the referrer a reward.')]}),
  f('moreJobs','boolean','full','Whether more jobs are on the portal than are listed.')]},
});

export const RECRUITMENT_TOOLS:readonly ToolContract[]=Object.freeze([ownReferralsTool,referralJobsTool]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const RECRUITMENT_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'finishCandidateImportTx','importCandidateRowTx','newPositionFromTemplateTx','positionTemplateChoicesTx']},
]);

registerPackTools({pack:'recruitment',contracts:RECRUITMENT_TOOLS,internal:RECRUITMENT_TOOL_INTERNAL});
