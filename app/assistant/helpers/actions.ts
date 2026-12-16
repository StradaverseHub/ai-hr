'use server';

import type {SessionContext} from '@/db/client';
import {getBrowserCommandSession} from '@/lib/session';
import {mayUseAssistant} from '@/core/assistant-grant';
import {AgentGrantError,AgentRunAdmissionError,AgentRunStartError,LEAVE_SKILL,grantAgentMandate,leaveSkillFormOptions,listAgents,newRunOperationKey,
 readAgentSkillEnablement,startLeaveSkillRun,type LeaveSkillRunRequest} from '@/core/agent-run';
import {MandateRefused} from '@/core/mandates/job-types';
import {revokeMandate} from '@/core/mandates/mandates';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {LEAVE_AGENT_KEY} from '@/components/agent-helpers/reads';
import {RUN_DURATIONS,type RunDuration} from '@/components/agent-helpers/run-words';

/** AI-native S7: the AI helpers page's actions (ADR 2026-12-14, S7 addendum section 5).
 *
 * Every action checks the caller on the server first (`signedIn`/`person` below: a signed-in login that is not an
 * agent) and then calls the owner's service, which decides everything else from the database: the grant's definer
 * checks key 1, the AI stop, the agent and every company's authority; Run now checks the mandate, the person's own
 * employment and the leave type or request; the revocation checks who may stop. Nothing posted names a user or a
 * person: the session does. A company, helper or run named by the browser is only ever an argument the service
 * verifies. The Leave agent is resolved here, never taken from the browser.
 *
 * Each answers with a value, never a redirect: the page redraws below the frame (lib/action-navigation.ts). */

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const DAY_MS=86_400_000;
/** The definer's own bound on changes in one run (app.ai_agent_mandate_grant, 9540). */
const CHANGES_PER_RUN_MAX=5;

/** A signed-in login that is not an agent, or null (an expired or missing session is a refusal, not an error page). */
async function signedIn():Promise<SessionContext|null>{
 let ctx:SessionContext;
 try{ctx=await getBrowserCommandSession();}catch{return null;}
 return ctx?.userId&&!ctx.agent?ctx:null;
}
/** As signedIn, and tied to a person: only a person grants a helper or starts its run. */
async function person():Promise<SessionContext|null>{
 const ctx=await signedIn();
 return ctx?.personId?ctx:null;
}
const guid=(value:unknown):string|null=>typeof value==='string'&&GUID.test(value)?value.toLowerCase():null;
const whole=(value:unknown,max:number):number|null=>{
 const n=typeof value==='number'?value:typeof value==='string'&&/^\d{1,3}$/.test(value)?Number(value):NaN;
 return Number.isSafeInteger(n)&&n>=1&&n<=max?n:null;
};

export type HelperGrantInput=Readonly<{companyIds:readonly string[];validUntil:string;runsPerDay:number;changesPerDay:number;stepsPerRun:number;
 notify:'each_action'|'daily_summary'}>;
export type HelperGrantResult=Readonly<{kind:'granted'}>|Readonly<{kind:'refused';reason:'invalid'|'notAllowed'|'off'|'noAgent'|'unavailable'}>;

/** Turns on (or changes, or renews) the person's Leave helper. The grant replaces any earlier one for the agent. */
export async function grantAgentHelperAction(input:HelperGrantInput):Promise<HelperGrantResult>{
 const ctx=await person();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 if(!(await mayUseAssistant(ctx)).allowed)return {kind:'refused',reason:'notAllowed'};
 const companyIds=Array.isArray(input?.companyIds)?[...new Set(input.companyIds.map(guid))]:[];
 if(!companyIds.length||companyIds.length>50||companyIds.some(id=>id===null))return {kind:'refused',reason:'invalid'};
 const notify=input.notify==='daily_summary'?'daily_summary':input.notify==='each_action'?'each_action':null;
 const day=typeof input.validUntil==='string'&&DAY.test(input.validUntil)?input.validUntil:null;
 if(!notify||!day||day<todayInKualaLumpur())return {kind:'refused',reason:'invalid'};
 const [caps,agents]=await Promise.all([readAgentSkillEnablement(ctx),listAgents(ctx)]);
 if(!caps.enabled)return {kind:'refused',reason:'off'};
 const leave=agents.find(agent=>agent.key===LEAVE_AGENT_KEY);
 if(!leave?.agentId||leave.retired)return {kind:'refused',reason:'noAgent'};
 const runsPerDay=whole(input.runsPerDay,caps.maxRunsPerDay),changesPerDay=whole(input.changesPerDay,caps.maxChangesPerDay),
  stepsPerRun=whole(input.stepsPerRun,caps.maxStepsPerRun);
 if(runsPerDay===null||changesPerDay===null||stepsPerRun===null)return {kind:'refused',reason:'invalid'};
 // Until the end of the chosen Kuala Lumpur day, and never past the administrator's longest validity.
 const now=Date.now(),end=Date.parse(`${day}T23:59:59.999+08:00`),latest=now+caps.maxValidityDays*DAY_MS-60_000;
 if(!Number.isFinite(end)||end<=now)return {kind:'refused',reason:'invalid'};
 try{
  await grantAgentMandate(ctx,{agentId:leave.agentId,skill:LEAVE_SKILL,companyIds:companyIds as string[],validUntil:new Date(Math.min(end,latest)),notify,
   limits:{changesPerDay,changesPerRun:Math.min(CHANGES_PER_RUN_MAX,changesPerDay),runsPerDay,stepsPerRun}});
 }catch(error){
  if(error instanceof AgentGrantError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
 return {kind:'granted'};
}

export type HelperStopResult=Readonly<{kind:'stopped'}>|Readonly<{kind:'refused';reason:'notAllowed'|'gone'|'invalid'}>;
/** Stops a helper at once (revokeMandate: the grantor, a group administrator, or the grantor's manager where the policy
 * allows; its open runs end in the same transaction). */
export async function stopAgentHelperAction(helperId:unknown):Promise<HelperStopResult>{
 const ctx=await signedIn();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const mandateId=guid(helperId);
 if(!mandateId)return {kind:'refused',reason:'invalid'};
 try{await revokeMandate(ctx,mandateId);}
 catch(error){
  if(error instanceof MandateRefused){
   if(error.reason==='revoked'||error.reason==='expired'||error.reason==='not_found')return {kind:'refused',reason:'gone'};
   if(error.reason==='invalid')return {kind:'refused',reason:'invalid'};
   return {kind:'refused',reason:'notAllowed'};
  }
  throw error;
 }
 return {kind:'stopped'};
}

export type RunFormLeaveType=Readonly<{leaveTypeId:string;name:string;canApplyFor:number}>;
export type RunFormRequest=Readonly<{leaveRequestId:string;leaveTypeName:string;startDate:string;endDate:string;durationType:string;days:number}>;
export type HelperRunFormResult=Readonly<{kind:'form';operationKey:string;leaveTypes:readonly RunFormLeaveType[];pendingRequests:readonly RunFormRequest[]}>
 |Readonly<{kind:'refused';reason:'invalid'|'notAllowed'}>;
/** Run now's form: the person's own leave types and pending requests in the company, and a fresh operation key for this
 * drawing of the form, so a double submit starts one run. */
export async function agentHelperRunFormAction(input:Readonly<{helperId:string;companyId:string}>):Promise<HelperRunFormResult>{
 const ctx=await person();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const mandateId=guid(input?.helperId),companyId=guid(input?.companyId);
 if(!mandateId||!companyId)return {kind:'refused',reason:'invalid'};
 try{
  const options=await leaveSkillFormOptions(ctx,{mandateId,companyId});
  return {kind:'form',operationKey:newRunOperationKey(),
   leaveTypes:options.leaveTypes.map(type=>({leaveTypeId:type.leaveTypeId,name:type.name,canApplyFor:type.canApplyFor})),
   pendingRequests:options.pendingRequests.map(request=>({leaveRequestId:request.leaveRequestId,leaveTypeName:request.leaveTypeName,
    startDate:request.startDate,endDate:request.endDate,durationType:request.durationType,days:request.days}))};
 }catch(error){
  if(error instanceof AgentRunStartError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
}

export type HelperRunInput=Readonly<{helperId:string;companyId:string;operationKey:string;intent:'apply'|'cancel';leaveTypeId?:string;startDate?:string;
 endDate?:string;durationType?:string;leaveRequestId?:string}>;
export type HelperRunResult=Readonly<{kind:'started';existing:boolean}>|Readonly<{kind:'refused';reason:'invalid'|'notAllowed'|'limit'}>;
/** Run now: starts one run of the Leave helper with the form's goal. The same operation key again is the same run. */
export async function startAgentHelperRunAction(input:HelperRunInput):Promise<HelperRunResult>{
 const ctx=await person();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const mandateId=guid(input?.helperId),companyId=guid(input?.companyId),operationKey=guid(input?.operationKey);
 if(!mandateId||!companyId||!operationKey)return {kind:'refused',reason:'invalid'};
 let request:LeaveSkillRunRequest;
 if(input.intent==='cancel'){
  const leaveRequestId=guid(input.leaveRequestId);
  if(!leaveRequestId)return {kind:'refused',reason:'invalid'};
  request={mandateId,companyId,operationKey,intent:'cancel',leaveRequestId};
 }else if(input.intent==='apply'){
  const leaveTypeId=guid(input.leaveTypeId);
  const startDate=typeof input.startDate==='string'&&DAY.test(input.startDate)?input.startDate:null;
  const endDate=typeof input.endDate==='string'&&DAY.test(input.endDate)?input.endDate:startDate;
  const duration=(RUN_DURATIONS as readonly string[]).includes(input.durationType as string)?input.durationType as RunDuration:undefined;
  if(!leaveTypeId||!startDate||!endDate)return {kind:'refused',reason:'invalid'};
  request={mandateId,companyId,operationKey,intent:'apply',leaveTypeId,startDate,endDate,...(duration?{durationType:duration}:{})};
 }else return {kind:'refused',reason:'invalid'};
 if(!(await mayUseAssistant(ctx)).allowed)return {kind:'refused',reason:'notAllowed'};
 try{
  const run=await startLeaveSkillRun(ctx,request);
  return {kind:'started',existing:run.existing===true};
 }catch(error){
  if(error instanceof AgentRunStartError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'notAllowed'};
  if(error instanceof AgentRunAdmissionError)return {kind:'refused',reason:error.code==='limit'?'limit':error.code==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
}
