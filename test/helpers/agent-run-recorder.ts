/** AI-native rebuild, slice S7 — records everything an agent run's planner is sent and answers, for scans (ADR 2026-12-14,
 * S7 addendum, section 2: no record id ever reaches a planner). Wraps a planner or a planner factory (plannerRouter, or a
 * model planner's) without changing what it does; usable by any runner test, the model planner's included.
 *
 *   const recorder=new PlannerRecorder();
 *   await driveJob(jobId,[agentRunHandler(recorder.factory(plannerRouter({})))]);
 *   expectNoRecordIds(recorder,{ids:[employmentId,leaveTypeId,cardId]});
 *
 * `sent` is the input as JSON, which is what a model planner would serialise; `decision` is what came back (null when
 * the planner threw: `thrown` is the error's name). Fictional data only. */
import {expect} from 'vitest';
import {HANDLE_PATTERN,RAW_ID_PATTERN} from '../../core/agent-run/planner-contract';
import type {AgentPlanner,AgentPlannerFactory,PlannerDecision,PlannerInput} from '../../core/agent-run/runner';

export type PlannerTurn=Readonly<{input:PlannerInput;sent:string;decision:PlannerDecision|null;thrown:string|null}>;

export class PlannerRecorder{
 readonly turns:PlannerTurn[]=[];
 /** `inner`, recording each turn. */
 planner(inner:AgentPlanner):AgentPlanner{
  const turns=this.turns;
  return Object.freeze({async next(input:PlannerInput){
   const sent=JSON.stringify(input);
   try{
    const decision=await inner.next(input);
    turns.push(Object.freeze({input,sent,decision,thrown:null}));
    return decision;
   }catch(error){
    turns.push(Object.freeze({input,sent,decision:null,thrown:error instanceof Error?error.name:typeof error}));
    throw error;
   }
  }});
 }
 /** A factory (or a planner, for every unit) whose planners record here. */
 factory(inner:AgentPlanner|AgentPlannerFactory):AgentPlannerFactory{
  return scope=>this.planner(typeof inner==='function'?inner(scope):inner);
 }
 /** Every record id shaped value in what the planners were sent, and in what they answered. */
 rawIds():readonly string[]{
  const found:string[]=[];
  const pattern=new RegExp(RAW_ID_PATTERN.source,'gi');
  for(const turn of this.turns){
   for(const text of [turn.sent,JSON.stringify(turn.decision)])for(const match of text.matchAll(pattern))found.push(match[0]);
  }
  return found;
 }
 /** The handles the planners read in read and preview replies (not the goal's), in order, with repeats. */
 replyHandles():readonly string[]{
  const found:string[]=[];
  const visit=(value:unknown)=>{
   if(typeof value==='string'){if(HANDLE_PATTERN.test(value))found.push(value);return;}
   if(Array.isArray(value)){value.forEach(visit);return;}
   if(value!==null&&typeof value==='object')for(const child of Object.values(value))visit(child);
  };
  for(const turn of this.turns){
   const last=turn.input.last;
   if(last&&'reply' in last&&last.reply.ok)visit(last.reply.output);
  }
  return found;
 }
}

/** The scan: the planners were asked at least once, at least one reply they read named records by handle, and nothing
 * they were sent or answered holds a record id: none matches RAW_ID_PATTERN, and none of `ids` (the fixture's own
 * records, compared without letter case) appears in any form the pattern might not catch. */
export function expectNoRecordIds(recorder:PlannerRecorder,options:Readonly<{ids:readonly string[];replyHandles?:boolean}>):void{
 expect(recorder.turns.length,'the planner was asked').toBeGreaterThan(0);
 for(const turn of recorder.turns)expect(turn.sent.length).toBeGreaterThan(2);
 if(options.replyHandles!==false)expect(recorder.replyHandles().length,'a reply named a record by handle').toBeGreaterThan(0);
 expect(recorder.rawIds()).toEqual([]);
 expect(options.ids.length).toBeGreaterThan(0);
 const text=recorder.turns.map(turn=>turn.sent+'\n'+JSON.stringify(turn.decision)).join('\n').toLowerCase();
 for(const id of options.ids){
  const lower=id.toLowerCase();
  expect(text,'record '+id).not.toContain(lower);
  expect(text,'record '+id+' without dashes').not.toContain(lower.replace(/-/g,''));
 }
}
