/** AI-native rebuild, slice S7 — the fixed procedure planner (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum,
 * sections 1 and 3; owner question 1). No model, no spend, no memory: each answer follows from the planner's input alone
 * (the goal, with handles, the run's recorded steps as codes and how a waited card ended).
 *
 *  - apply: read the balance of the goal's employment, preview the application, apply (the checkpoint answers "ask me":
 *    a card, and the run waits), then finish once the card has ended;
 *  - cancel: withdraw the goal's request (a card), then finish;
 *  - any refused step (a refused preview: no balance, a clash), or a woken run: finish. The runner then ends the run by
 *    its own rules (refused with the owner's code when nothing was prepared; from the card after a wake).
 * A step a lost worker left unfinished is asked for again: the next step is always the first one of the procedure not
 * yet done. It names records by the goal's handles only, so its input never holds a record id. */
import type {AgentPlanner,PlannerDecision,PlannerInput} from './runner';

const FINISH:PlannerDecision=Object.freeze({tool:'finish' as const});
const done=(input:PlannerInput,tool:string,contract:string)=>input.steps.some(step=>step.tool===tool&&step.contract===contract&&step.state==='done');
const changed=(input:PlannerInput)=>input.steps.some(step=>(step.tool==='run'||step.tool==='commit')&&step.state==='done');

/** The next step of the skill's procedure for this input. */
export function procedureStep(input:PlannerInput):PlannerDecision{
 const goal=input.goal;
 if(input.resumed||changed(input)||input.steps.some(step=>step.state==='refused'))return FINISH;
 if(goal.intent==='cancel'){
  if(!goal.leaveRequest)return FINISH;
  return Object.freeze({tool:'run' as const,name:'leave.cancel_own_request',input:Object.freeze({leaveRequestId:goal.leaveRequest})});
 }
 if(!goal.leaveType||!goal.startDate||!goal.endDate)return FINISH;
 if(!done(input,'read','leave.balance'))
  return Object.freeze({tool:'read' as const,name:'leave.balance',input:Object.freeze({employmentId:goal.employment})});
 const application=Object.freeze({employmentId:goal.employment,leaveTypeId:goal.leaveType,startDate:goal.startDate,endDate:goal.endDate,
  ...(goal.durationType?{durationType:goal.durationType}:{}),...(goal.halfDayEdge?{halfDayEdge:goal.halfDayEdge}:{})});
 if(!done(input,'preview','leave.preview_application'))
  return Object.freeze({tool:'preview' as const,name:'leave.preview_application',input:application});
 return Object.freeze({tool:'run' as const,name:'leave.apply',input:application});
}

/** The procedure as a planner port. */
export function procedurePlanner():AgentPlanner{
 return Object.freeze({async next(input:PlannerInput){return procedureStep(input);}});
}
