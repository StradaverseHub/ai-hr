/** 274894d1 — the rule of the page "Replacement public holidays": what is in force, what a change would do, and saving it.
 *
 * A rule that assigns days is saved only with its effect: the result of the effect job (core/replacement-holiday-effect-job.ts) for the
 * very same choice, against the rules as they are saved now, not older than a day. The digest and the job's owner are read here, never
 * taken from the browser. Switching off assigns nothing and takes nothing back, so it only names how many days stay. */
import {and,asc,eq,isNotNull,lte,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {company,replacementHolidayPolicy} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {bulkJobActive,type BulkJobState} from '../lib/bulk-job';
import {todayInKualaLumpur} from '../lib/hr-date';
import {policyOn,type ReplacementPolicy} from '../lib/holiday-replacement';
import {REPLACEMENT_EFFECT_HOURS,REPLACEMENT_REST_MODES,sameRuleChoice,type ReplacementEffectResult,type ReplacementRestMode,type ReplacementRuleChoice} from '../lib/replacement-holiday-rule';
import {enqueueBulkJobTx,isBulkJobId,listBulkJobsTx,type BulkJobRow} from './bulk-job';
import {lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {replacementDigest} from './holiday-replacement-plan';
import {earliestReplacementRuleStart,saveReplacementHolidayPolicyTx} from './holiday-replacements';

const EFFECT='replacement_holiday_effect',UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type ReplacementRuleRefusal='notAllowed'|'date'|'laterThanSaved'|'effect'|'nothingToSwitchOff'|'companyOnly';
export class ReplacementRuleRefused extends Error{constructor(readonly reason:ReplacementRuleRefusal){super(`Replacement public holiday rule refused: ${reason}`);this.name='ReplacementRuleRefused';}}
const refuse=(reason:ReplacementRuleRefusal):never=>{throw new ReplacementRuleRefused(reason);};
const isoDate=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;

/** May the caller set this rule? The companies they administer, read once; the rule for all companies needs a grant that covers all. */
export async function replacementRuleAuthorityTx(tx:Tx,companyId:string|null):Promise<boolean>{
 const [row]=await tx.execute<{allowed:boolean}>(sql`with a as materialized (select app.employment_admin_maps(true)->'a' as part)
  select coalesce(jsonb_exists(a.part,'all') or jsonb_exists(a.part->'ids',${companyId}::uuid::text),false) as allowed from a`);
 return row?.allowed===true;
}
const versionsTx=(tx:Tx)=>tx.select().from(replacementHolidayPolicy).orderBy(asc(replacementHolidayPolicy.effectiveFrom),asc(replacementHolidayPolicy.id));
/** One value for the saved rules the caller can read. Versions are never changed, only added. */
export async function replacementRulesDigestTx(tx:Tx):Promise<string>{return replacementDigest((await versionsTx(tx)).map(row=>row.id).sort());}

function checkedChoice(ctx:SessionContext,p:ReplacementRuleChoice):ReplacementRuleChoice{
 if(!isAdmin(ctx))refuse('notAllowed');
 const choice={companyId:p.companyId??null,action:p.action,effectiveFrom:p.effectiveFrom};
 if(choice.companyId!==null&&!UUID.test(choice.companyId))refuse('notAllowed');
 if(!['on','follow','off'].includes(choice.action)||choice.action==='follow'&&choice.companyId===null)refuse('companyOnly');
 if(!isoDate(choice.effectiveFrom)||choice.effectiveFrom<earliestReplacementRuleStart()||choice.effectiveFrom>lastRuleStart())refuse('date');
 return choice;
}
/** Two years ahead is enough to plan a rule, and keeps a mistyped year out of an immutable record. */
const lastRuleStart=()=>`${Number(todayInKualaLumpur().slice(0,4))+2}-12-31`;
/** Saved versions are history: a new one starts after every one of the same company, or of all companies. */
async function assertAfterSavedTx(tx:Tx,choice:ReplacementRuleChoice){
 const own=(await versionsTx(tx)).filter(row=>row.companyId===choice.companyId);
 if(own.some(row=>row.effectiveFrom>=choice.effectiveFrom))refuse('laterThanSaved');
}
/** Queue the read-only job that works out what the choice does. One per customer at a time; the next waits. */
export function startReplacementEffect(ctx:SessionContext,p:ReplacementRuleChoice):Promise<{jobId:string}>{
 return Promise.resolve().then(()=>checkedChoice(ctx,p)).then(choice=>{
  if(choice.action==='off')refuse('effect');
  return withTenant(ctx,async tx=>{
   if(!await replacementRuleAuthorityTx(tx,choice.companyId))refuse('notAllowed');
   await assertAfterSavedTx(tx,choice);
   const {row}=await enqueueBulkJobTx(tx,ctx,{kind:EFFECT,input:{choices:choice}});
   return {jobId:row.id};
  });
 });
}
/** The finished effect, when it still answers for this choice. */
async function currentEffectTx(tx:Tx,ctx:SessionContext,p:{jobId:string;choice:ReplacementRuleChoice}):Promise<ReplacementEffectResult|null>{
 if(!isBulkJobId(p.jobId))return null;
 const [job]=await tx.execute<Pick<BulkJobRow,'state'|'result'|'finished_at'>>(sql`select state,result,finished_at from bulk_job where id=${p.jobId}::uuid and kind=${EFFECT} and created_by=${ctx.userId??null}::uuid`);
 const result=job?.result as ReplacementEffectResult|null;
 return job?.state==='completed'&&result&&sameRuleChoice(result.choice,p.choice)&&result.rules===await replacementRulesDigestTx(tx)&&fresh(job.finished_at)?result:null;
}
const fresh=(finishedAt:Date|string|null)=>finishedAt!==null&&Date.now()-new Date(finishedAt).getTime()<REPLACEMENT_EFFECT_HOURS*3_600_000;
const BASIS:Record<ReplacementRestMode,string>={scheduled_rest:'Every rest day counts.',last_weekly_rest:'Only the last rest day of the week counts.'};
/** The reason that is stored with a version; the page says the same in the reader's language. */
const basisOf=(choice:ReplacementRuleChoice,restMode:ReplacementRestMode):string=>{
 const all=choice.companyId===null;
 if(choice.action==='follow')return 'The company follows the rule for all companies.';
 return choice.action==='on'?`${all?'Rule for all companies.':'Own rule of the company.'} ${BASIS[restMode]}`:`${all?'The rule for all companies':'The rule of the company'} is switched off. Assigned days stay.`;
};
const GENERATED=new Set(['on','follow','off'].flatMap(action=>['company',null].flatMap(companyId=>REPLACEMENT_REST_MODES.map(mode=>basisOf({action:action as ReplacementRuleChoice['action'],companyId,effectiveFrom:''},mode)))));
/** Save the rule. `on` and `follow` need the effect the person was shown; `off` needs a rule that is in force on the date. */
export function saveReplacementRule(ctx:SessionContext,p:ReplacementRuleChoice&{restMode?:ReplacementRestMode;jobId?:string|null}):Promise<{id:string}>{
 return Promise.resolve().then(()=>checkedChoice(ctx,p)).then(choice=>{
  const restMode=p.restMode??'scheduled_rest';
  if(choice.action==='on'&&!REPLACEMENT_REST_MODES.includes(p.restMode as ReplacementRestMode))refuse('effect');
  return withTenant(ctx,async tx=>{
   // First: the rules cannot change between this check and the save.
   await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
   if(!await replacementRuleAuthorityTx(tx,choice.companyId))refuse('notAllowed');
   await assertAfterSavedTx(tx,choice);
   if(choice.action==='off'){
    const versions=await versionsTx(tx),inForce=choice.companyId===null?policyOn(versions.filter(row=>row.companyId===null),choice.effectiveFrom):policyOn(versions,choice.effectiveFrom,choice.companyId);
    if(!inForce?.confirmed)refuse('nothingToSwitchOff');
   }else if(!await currentEffectTx(tx,ctx,{jobId:p.jobId??'',choice}))refuse('effect');
   return saveReplacementHolidayPolicyTx(tx,ctx,{companyId:choice.companyId,effectiveFrom:choice.effectiveFrom,regime:'company_confirmed',confirmed:choice.action==='on',restMode,halfEligible:true,searchDays:366,followsOrganisation:choice.action==='follow',reason:basisOf(choice,restMode)});
  });
 });
}

export type ReplacementRuleVersion=Pick<ReplacementPolicy,'id'|'effectiveFrom'|'confirmed'|'restMode'>&{companyId:string|null;regime:ReplacementPolicy['regime'];followsOrganisation:boolean;/** The basis HR wrote on the earlier form. */note:string|null;createdAt:string};
export type ReplacementRuleState={
 /** The version that decides a public holiday of today, and one that starts later. */
 current:ReplacementRuleVersion|null;next:ReplacementRuleVersion|null;
 /** Newest first. */
 versions:ReplacementRuleVersion[];
};
export type ReplacementEffectView={
 jobId:string;state:BulkJobState;active:boolean;percent:number;stepsDone:number;stepsTotal:number;employees:number;error:string|null;
 choice:ReplacementRuleChoice|null;
 /** Null until finished; `current` false once a rule was saved since, or after a day. */
 result:ReplacementEffectResult|null;current:boolean;
};
export type ReplacementRuleView={
 today:string;earliest:string;latest:string;
 /** The caller administers every company and may set the rule for all of them. */
 mayEditAll:boolean;
 organisation:ReplacementRuleState;
 /** Companies whose own version decides today, also one that is off: the rule for all companies does not reach them. */
 own:{companyId:string;name:string;state:ReplacementRuleState}[];
 /** The start of the last version of every company that has one ('' for the rule for all companies): the next one starts later. */
 lastSaved:Record<string,string>;
 effect:ReplacementEffectView|null;
 /** The check of existing records after a rule was saved. `failed`: not checked yet, because something went wrong; it is tried again. */
 progress:{employees:number;checked:number;failed:number;active:boolean;
  /** The first of the employees somebody has to look at; `unsettled`: how many there are. */
  unsettled:number;attention:{employmentId:string;name:string;code:string|null;error:string|null;days:string[]}[]};
};
const versionOf=(row:typeof replacementHolidayPolicy.$inferSelect):ReplacementRuleVersion=>({id:row.id,companyId:row.companyId,effectiveFrom:row.effectiveFrom,regime:row.regime,confirmed:row.confirmed,restMode:row.restMode,followsOrganisation:row.followsOrganisation,note:GENERATED.has(row.reason)?null:row.reason,createdAt:row.createdAt.toISOString()});
function stateOf(rows:readonly ReplacementRuleVersion[],today:string):ReplacementRuleState{
 const versions=[...rows].sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom));
 return {current:versions.find(row=>row.effectiveFrom<=today)??null,next:versions.filter(row=>row.effectiveFrom>today).at(-1)??null,versions};
}
function effectView(job:BulkJobRow|undefined,rules:string):ReplacementEffectView|null{
 if(!job)return null;
 const result=job.state==='completed'?job.result as ReplacementEffectResult|null:null,active=bulkJobActive(job.state);
 // The kernel clears a finished job's input; its plan and result still name the choice.
 const choice=result?.choice??(job.plan as {choice?:ReplacementRuleChoice}|null)?.choice??(job.input as {choices?:ReplacementRuleChoice}|null)?.choices??null;
 return {jobId:job.id,state:job.state,active,stepsDone:job.steps_done,stepsTotal:job.steps_total,percent:job.state==='completed'?100:job.steps_total?Math.min(99,Math.floor(job.steps_done/job.steps_total*100)):0,
  employees:Number(job.counters?.employees??0),error:job.error,choice,result,current:!!result&&result.rules===rules&&fresh(job.finished_at)};
}
/** Everything the rule panel shows, in one read. Null for somebody who administers no company. */
export async function replacementRuleView(ctx:SessionContext):Promise<ReplacementRuleView|null>{
 if(!isAdmin(ctx))return null;
 const today=todayInKualaLumpur();
 return withTenant(ctx,async tx=>{
  const rows=await tx.select({policy:replacementHolidayPolicy,companyName:company.legalName}).from(replacementHolidayPolicy).leftJoin(company,eq(company.id,replacementHolidayPolicy.companyId)).orderBy(asc(replacementHolidayPolicy.effectiveFrom));
  const all=rows.map(row=>versionOf(row.policy)),names=new Map(rows.flatMap(row=>row.policy.companyId?[[row.policy.companyId,row.companyName??''] as const]:[]));
  const [job]=await listBulkJobsTx(tx,ctx,EFFECT,1),rules=replacementDigest(all.map(row=>row.id).sort());
  const [check]=await tx.execute<{employees:number;checked:number;failed:number;unsettled:number;attention:{employmentId:string;name:string;code:string|null;error:string|null;days:string[]}[]|null}>(sql`select p.employees,p.checked,p.failed,p.unsettled,
    (select jsonb_agg(jsonb_build_object('employmentId',e.id,'name',person.full_name,'code',e.employee_code,'error',q.last_error,'days',(select coalesce(jsonb_agg(c.value->>'date' order by c.value->>'date'),'[]'::jsonb) from jsonb_array_elements(q.calendar_conflicts) c)) order by q.last_error is null,person.full_name)
      from replacement_holiday_queue q join employment e on e.id=q.employment_id join person on person.id=e.person_id where q.employment_id=any(p.attention)) as attention
   from app.replacement_holiday_check_progress() p`);
  const [employees,checked,failed,unsettled]=[check?.employees,check?.checked,check?.failed,check?.unsettled].map(count=>Number(count??0));
  return {today,earliest:earliestReplacementRuleStart(today),latest:lastRuleStart(),mayEditAll:await replacementRuleAuthorityTx(tx,null),
   organisation:stateOf(all.filter(row=>row.companyId===null),today),
   own:[...names].map(([companyId,name])=>({companyId,name,state:stateOf(all.filter(row=>row.companyId===companyId),today)}))
    .filter(({state})=>state.current&&!state.current.followsOrganisation||state.next).sort((a,b)=>a.name.localeCompare(b.name)),
   lastSaved:Object.fromEntries(all.map(row=>[row.companyId??'',row.effectiveFrom])),
   effect:effectView(job,rules),progress:{employees,checked,failed,active:all.length>0&&checked+failed<employees,unsettled,attention:check?.attention??[]}};
 });
}
/** How many assigned replacement public holidays, of public holidays from `from` on, stay when the rule is switched off. */
export async function replacementDaysThatStay(ctx:SessionContext,p:{companyId:string|null;from:string}):Promise<number>{
 const {companyId,effectiveFrom:from}=checkedChoice(ctx,{companyId:p.companyId,action:'off',effectiveFrom:p.from});
 return withTenant(ctx,async tx=>{
  if(!await replacementRuleAuthorityTx(tx,companyId))refuse('notAllowed');
  // The rule for all companies does not reach a company whose own version is in force on the date.
  const own=companyId===null?(await tx.select().from(replacementHolidayPolicy).where(and(isNotNull(replacementHolidayPolicy.companyId),lte(replacementHolidayPolicy.effectiveFrom,from)))).flatMap(row=>row.companyId?[row]:[]):[];
  const without=[...new Set(own.map(row=>row.companyId!))].filter(id=>{const version=policyOn(own.filter(row=>row.companyId===id),from);return version&&!version.followsOrganisation;});
  const companies=companyId?[companyId]:without.length?(await tx.select({id:company.id}).from(company)).map(row=>row.id).filter(id=>!without.includes(id)):null;
  const [row]=await tx.execute<{n:number}>(sql`select count(*)::int as n from app.replacement_holiday_cases(null,${companies?`{${companies.join(',')}}`:null}::uuid[],'assigned',${from}::date,null,null,false,null)`);
  return Number(row?.n??0);
 });
}
