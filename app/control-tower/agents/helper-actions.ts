'use server';

import type {SessionContext} from '@/db/client';
import {getBrowserCommandSession} from '@/lib/session';
import {isGroupAdmin} from '@/lib/authz-model';
import {AGENT_SKILL_CEILINGS,AgentGrantError,createAgent,listAgents,retireAgent,setAgentSkillEnablement} from '@/core/agent-run';
import {MandateRefused} from '@/core/mandates/job-types';
import {LEAVE_AGENT_KEY} from '@/components/agent-helpers/reads';

/** AI-native S7: AI settings › What is on, recurring work and helpers (ADR 2026-12-14, S7 addendum section 5). Turning AI helpers
 * on for the group with their limits (key 1), and creating or retiring the Leave agent, are a group administrator's.
 *
 * Each action checks the caller on the server first (`administrator` below: a signed-in login, not an agent, holding a
 * group-wide administrator grant), then the owner's service checks again from the database (setAgentSkillEnablement's
 * authority statement; the 9520 definers' is_group_admin). The agent to retire is resolved here, never taken from the
 * browser. Each answers with a value; the page redraws below the frame. */

async function administrator():Promise<SessionContext|null>{
 let ctx:SessionContext;
 try{ctx=await getBrowserCommandSession();}catch{return null;}
 return ctx?.userId&&!ctx.agent&&isGroupAdmin(ctx)?ctx:null;
}
const within=(value:unknown,bound:Readonly<{min:number;max:number}>):number|null=>{
 const n=typeof value==='number'?value:typeof value==='string'&&/^\d{1,3}$/.test(value)?Number(value):NaN;
 return Number.isInteger(n)&&n>=bound.min&&n<=bound.max?n:null;
};

export type AgentHelpersAdminResult=Readonly<{kind:'saved'}>|Readonly<{kind:'refused';reason:'notAllowed'|'invalid'|'none'}>;

export type AgentSkillsInput=Readonly<{enabled:boolean;maxValidityDays:number;maxRunsPerDay:number;maxStepsPerRun:number;maxChangesPerDay:number}>;
/** Key 1: AI helpers on or off for the group, and the limits every person's helper is held to. */
export async function setAgentSkillsAction(input:AgentSkillsInput):Promise<AgentHelpersAdminResult>{
 const ctx=await administrator();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const maxValidityDays=within(input?.maxValidityDays,AGENT_SKILL_CEILINGS.maxValidityDays),maxRunsPerDay=within(input?.maxRunsPerDay,AGENT_SKILL_CEILINGS.maxRunsPerDay),
  maxStepsPerRun=within(input?.maxStepsPerRun,AGENT_SKILL_CEILINGS.maxStepsPerRun),maxChangesPerDay=within(input?.maxChangesPerDay,AGENT_SKILL_CEILINGS.maxChangesPerDay);
 if(typeof input?.enabled!=='boolean'||maxValidityDays===null||maxRunsPerDay===null||maxStepsPerRun===null||maxChangesPerDay===null)
  return {kind:'refused',reason:'invalid'};
 try{await setAgentSkillEnablement(ctx,{enabled:input.enabled,maxValidityDays,maxRunsPerDay,maxStepsPerRun,maxChangesPerDay});}
 catch(error){
  if(error instanceof MandateRefused)return {kind:'refused',reason:error.reason==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
 return {kind:'saved'};
}

/** Sets up the Leave agent for the group (once; a retired one can be set up again). */
export async function createLeaveAgentAction():Promise<AgentHelpersAdminResult>{
 const ctx=await administrator();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const leave=(await listAgents(ctx)).find(agent=>agent.key===LEAVE_AGENT_KEY);
 if(leave?.agentId&&!leave.retired)return {kind:'saved'};
 try{await createAgent(ctx,LEAVE_AGENT_KEY);}
 catch(error){
  if(error instanceof AgentGrantError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
 return {kind:'saved'};
}

/** Retires the Leave agent: every helper naming it stops at once and anything waiting for an answer is withdrawn. */
export async function retireLeaveAgentAction():Promise<AgentHelpersAdminResult>{
 const ctx=await administrator();
 if(!ctx)return {kind:'refused',reason:'notAllowed'};
 const leave=(await listAgents(ctx)).find(agent=>agent.key===LEAVE_AGENT_KEY);
 if(!leave?.agentId||leave.retired)return {kind:'refused',reason:'none'};
 try{await retireAgent(ctx,leave.agentId);}
 catch(error){
  if(error instanceof AgentGrantError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'notAllowed'};
  throw error;
 }
 return {kind:'saved'};
}
