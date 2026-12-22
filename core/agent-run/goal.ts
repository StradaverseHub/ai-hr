/** AI-native rebuild, slice S7 — a run's goal and the goal fence (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum,
 * section 1, and section 14, revision 4).
 *
 * A run has a structured goal, chosen on a form from the person's own records, never typed as a sentence: the intent
 * (apply, or cancel a pending request), the grantor's own employment in the run's company, the leave type or the request,
 * the dates and the half-day code. It is written with the run's admission (app.ai_agent_run_goal_put, migration 9540) and
 * read once at each unit's start (app.ai_agent_run_goal_read). Reasons and remarks are never part of it: the person types
 * them on the card.
 *
 *  - storedGoalOf: the goal as the database holds it, checked again here with the definer's own rules (zod). Anything
 *    else is no goal, and the run fails closed;
 *  - goalView: what a planner reads (PlannerInput.goal): the same goal with handles in place of record ids, issued first
 *    in the unit's table (the employment, then the leave type or the request);
 *  - goalFence: what a step may do under the goal, after its handles are resolved. Each intent allows exactly one change
 *    contract and its preview (apply: leave.preview_application and leave.apply; cancel: leave.cancel_own_request), and
 *    every read must name the goal's employment. The input's keys must equal the goal's projection for that contract
 *    exactly, with equal values: no missing key (an omitted durationType would turn a half-day goal into a full day,
 *    packs/leave/changes.ts) and no extra key. Anything else is `off_goal`, and the run ends. leave.edit_own_request and
 *    leave.request_cancellation stay frozen in the mandate (the skill offers them) but no goal binds them, so the fence
 *    refuses them. The fence is what keeps a model planner, when one is allowed, from applying for anything the person
 *    did not pick. */
import {z} from 'zod';
import {DURATION_TYPES,GOAL_INTENTS,HALF_DAY_EDGES,PLANNER_KINDS,type GoalIntent,type PlannerGoalView,type PlannerKind,type StoredGoal} from './planner-contract';
import type {HandleTable} from './handles';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const id=z.string().regex(ID).transform(value=>value.toLowerCase());
/** A real calendar day, as the definer casts it. */
const day=z.string().regex(DAY).refine(value=>{
 const parsed=new Date(value+'T00:00:00Z');
 return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
});
/** The definer's rules (9540 app.ai_agent_run_goal_put): known keys only, every value a string; apply names a leave type
 * and both dates and never a request; cancel names the request; the dates are real and in order. */
const STORED_GOAL=z.strictObject({
 intent:z.enum(GOAL_INTENTS),employmentId:id,leaveTypeId:id.optional(),leaveRequestId:id.optional(),startDate:day.optional(),
 endDate:day.optional(),durationType:z.enum(DURATION_TYPES).optional(),
 // b19e17cd: optional. The goal store (9540 app.ai_agent_run_goal_put) does not take it yet, so no stored goal holds it
 // until that definer is widened; requestLeave decides whether the half day is allowed.
 halfDayEdge:z.enum(HALF_DAY_EDGES).optional(),
}).superRefine((goal,check)=>{
 if(goal.intent==='apply'&&(!goal.leaveTypeId||!goal.startDate||!goal.endDate||goal.leaveRequestId!==undefined))
  check.addIssue({code:'custom',message:'An application names a leave type and both dates, and no request.'});
 if(goal.intent==='cancel'&&!goal.leaveRequestId)check.addIssue({code:'custom',message:'A cancellation names the request.'});
 if(goal.startDate&&goal.endDate&&goal.startDate>goal.endDate)check.addIssue({code:'custom',message:'The dates are out of order.'});
});
const STORED=z.strictObject({goal:STORED_GOAL,planner:z.enum(PLANNER_KINDS)});

export type RunGoal=Readonly<{goal:StoredGoal;planner:PlannerKind}>;
/** The goal read's answer ({goal, planner}), checked; null for no goal or anything malformed. */
export function storedGoalOf(value:unknown):RunGoal|null{
 const parsed=STORED.safeParse(value);
 if(!parsed.success)return null;
 const g=parsed.data.goal;
 const goal:StoredGoal=g.intent==='apply'
  ?Object.freeze({intent:'apply' as const,employmentId:g.employmentId,leaveTypeId:g.leaveTypeId,startDate:g.startDate,endDate:g.endDate,
   ...(g.durationType?{durationType:g.durationType}:{}),...(g.halfDayEdge?{halfDayEdge:g.halfDayEdge}:{})})
  // A cancellation is about its request alone: dates or a type stored beside it bind nothing.
  :Object.freeze({intent:'cancel' as const,employmentId:g.employmentId,leaveRequestId:g.leaveRequestId});
 return Object.freeze({goal,planner:parsed.data.planner});
}

/** The goal as a planner reads it, its records issued as the unit's first handles. */
export function goalView(goal:StoredGoal,handles:HandleTable):PlannerGoalView{
 const employment=handles.issue('employment',goal.employmentId);
 if(goal.intent==='cancel')
  return Object.freeze({intent:'cancel' as const,employment,leaveRequest:handles.issue('leave_request',String(goal.leaveRequestId))});
 return Object.freeze({intent:'apply' as const,employment,leaveType:handles.issue('leave_type',String(goal.leaveTypeId)),
  startDate:goal.startDate,endDate:goal.endDate,...(goal.durationType?{durationType:goal.durationType}:{}),...(goal.halfDayEdge?{halfDayEdge:goal.halfDayEdge}:{})});
}

/** The one change and its preview each intent allows. */
export const GOAL_CHANGES:Readonly<Record<GoalIntent,Readonly<{preview:string|null;change:string}>>>=Object.freeze({
 apply:Object.freeze({preview:'leave.preview_application',change:'leave.apply'}),
 cancel:Object.freeze({preview:null,change:'leave.cancel_own_request'}),
});
/** The reads a goal allows, each with the input it must have: the goal's employment, nothing else. */
const GOAL_READS:Readonly<Record<string,(goal:StoredGoal)=>Readonly<Record<string,string>>>>=Object.freeze({
 'leave.balance':(goal:StoredGoal)=>Object.freeze({employmentId:goal.employmentId}),
});

/** The input a step of `tool` on `contract` must have under the goal, exactly; null when the goal allows no such step. */
export function goalProjection(goal:StoredGoal,tool:'read'|'preview'|'run',contract:string):Readonly<Record<string,string>>|null{
 if(tool==='read')return Object.prototype.hasOwnProperty.call(GOAL_READS,contract)?GOAL_READS[contract](goal):null;
 const allowed=GOAL_CHANGES[goal.intent];
 if(tool==='preview'?contract!==allowed.preview:contract!==allowed.change)return null;
 if(goal.intent==='cancel')return Object.freeze({leaveRequestId:String(goal.leaveRequestId)});
 return Object.freeze({employmentId:goal.employmentId,leaveTypeId:String(goal.leaveTypeId),startDate:String(goal.startDate),
  endDate:String(goal.endDate),...(goal.durationType?{durationType:goal.durationType}:{}),...(goal.halfDayEdge?{halfDayEdge:goal.halfDayEdge}:{})});
}

/** The goal fence for one step whose handles are resolved: null when the step does exactly what the goal says, else
 * `off_goal`. Record ids compare as the database writes them (lower case); every other value exactly. */
export function goalFence(goal:StoredGoal,tool:'read'|'preview'|'run',contract:string,input:Readonly<Record<string,unknown>>):'off_goal'|null{
 const wanted=goalProjection(goal,tool,contract);
 if(!wanted||typeof input!=='object'||input===null||Array.isArray(input))return 'off_goal';
 const keys=Object.keys(input).sort(),expected=Object.keys(wanted).sort();
 if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))return 'off_goal';
 for(const key of expected){
  const given=input[key];
  if(typeof given!=='string')return 'off_goal';
  const same=ID.test(wanted[key])?given.toLowerCase()===wanted[key]:given===wanted[key];
  if(!same)return 'off_goal';
 }
 return null;
}
