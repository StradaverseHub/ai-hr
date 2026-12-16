/** AI-native rebuild, slice S7 — a run's goal, the goal fence and the procedure planner (core/agent-run/goal.ts,
 * core/agent-run/procedure-planner.ts; ADR 2026-12-14, S7 addendum, sections 1 and 3, and section 14, revision 4). No
 * database: the goal as 9540's goal read would return it, a unit's handle table, and the planner's own input.
 *
 *  - storedGoalOf takes only what the definer (app.ai_agent_run_goal_put) takes: known keys, strings, apply with a type
 *    and two real, ordered dates and no request, cancel with a request; a cancellation keeps its request alone;
 *  - goalView issues the goal's records as the unit's first handles, employment first, and holds no record id;
 *  - the fence: each intent allows its one change and that change's preview, each with exactly the goal's input, and the
 *    balance read of the goal's own employment; anything else is off_goal. A cancel run calling leave.apply is off_goal
 *    whatever the dates; a half-day goal's step that leaves durationType out is off_goal (the owner would read it as a
 *    full day), and so is one that adds it to a full-day goal;
 *  - the procedure: apply reads the balance, previews, applies, then finishes; cancel withdraws, then finishes; a refused
 *    step, a change already prepared or a woken run finishes; an interrupted step is asked for again. Every step it
 *    proposes holds handles only and, resolved, passes the fence. */
import {describe,expect,it} from 'vitest';
import {GOAL_CHANGES,goalFence,goalProjection,goalView,storedGoalOf} from '../core/agent-run/goal';
import {HandleTable,holdsRawId,resolveDecision} from '../core/agent-run/handles';
import {HANDLE_PATTERN,RAW_ID_PATTERN,type StoredGoal} from '../core/agent-run/planner-contract';
import {procedurePlanner,procedureStep} from '../core/agent-run/procedure-planner';
import type {AgentStepView,PlannerDecision,PlannerInput} from '../core/agent-run/runner';

const RUN='7d3e2c1b-0a9f-4e8d-8c7b-6a5f4e3d2c1b';
const EMPLOYMENT='e0e0e0e0-1111-4111-8111-11111111111e',OTHER_EMPLOYMENT='e1e1e1e1-2222-4222-8222-22222222222e';
const TYPE='a0a0a0a0-3333-4333-8333-33333333333a',OTHER_TYPE='a1a1a1a1-4444-4444-8444-44444444444a';
const REQUEST='c0c0c0c0-5555-4555-8555-55555555555c',OTHER_REQUEST='c1c1c1c1-6666-4666-8666-66666666666c';
const SKILL='leave.apply_for_me';
const APPLY:StoredGoal={intent:'apply',employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-08',endDate:'2027-03-09'};
const HALF_DAY:StoredGoal={intent:'apply',employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-10',endDate:'2027-03-10',durationType:'half_day_pm'};
const CANCEL:StoredGoal={intent:'cancel',employmentId:EMPLOYMENT,leaveRequestId:REQUEST};

describe('the stored goal',()=>{
 it('takes what the definer takes, ids in lower case, and keeps a cancellation\'s request alone',()=>{
  expect(storedGoalOf({goal:{...APPLY,employmentId:EMPLOYMENT.toUpperCase(),leaveTypeId:TYPE.toUpperCase()},planner:'procedure'}))
   .toEqual({goal:APPLY,planner:'procedure'});
  expect(storedGoalOf({goal:HALF_DAY,planner:'model'})).toEqual({goal:HALF_DAY,planner:'model'});
  expect(storedGoalOf({goal:CANCEL,planner:'procedure'})).toEqual({goal:CANCEL,planner:'procedure'});
  // Dates or a type stored beside a cancellation bind nothing.
  expect(storedGoalOf({goal:{...CANCEL,leaveTypeId:TYPE,startDate:'2027-03-08',endDate:'2027-03-08',durationType:'full_day'},planner:'procedure'}))
   .toEqual({goal:CANCEL,planner:'procedure'});
  const read=storedGoalOf({goal:APPLY,planner:'procedure'});
  expect(read&&Object.isFrozen(read.goal)).toBe(true);
 });
 it('refuses anything else: the run then fails closed',()=>{
  const cases:[string,unknown][]=[
   ['nothing',null],['a goal with no planner',{goal:APPLY}],['an unknown planner',{goal:APPLY,planner:'llm'}],
   ['an extra key beside the goal',{goal:APPLY,planner:'procedure',why:'x'}],
   ['an extra key in the goal',{goal:{...APPLY,remark:'Fictional remark'},planner:'procedure'}],
   ['an unknown intent',{goal:{...APPLY,intent:'edit'},planner:'procedure'}],
   ['an employment that is not a record id',{goal:{...APPLY,employmentId:'mine'},planner:'procedure'}],
   ['a value that is not a string',{goal:{...APPLY,startDate:20270308},planner:'procedure'}],
   ['an application with no type',{goal:{...APPLY,leaveTypeId:undefined},planner:'procedure'}],
   ['an application with one date',{goal:{...APPLY,endDate:undefined},planner:'procedure'}],
   ['an application naming a request',{goal:{...APPLY,leaveRequestId:REQUEST},planner:'procedure'}],
   ['a cancellation with no request',{goal:{intent:'cancel',employmentId:EMPLOYMENT},planner:'procedure'}],
   ['a day that is not one',{goal:{...APPLY,startDate:'2027-02-29',endDate:'2027-03-01'},planner:'procedure'}],
   ['a date with a time',{goal:{...APPLY,startDate:'2027-03-08T00:00:00Z'},planner:'procedure'}],
   ['dates out of order',{goal:{...APPLY,startDate:'2027-03-10',endDate:'2027-03-09'},planner:'procedure'}],
   ['an unknown half-day code',{goal:{...APPLY,durationType:'half_day'},planner:'procedure'}],
  ];
  for(const [label,value] of cases)expect(storedGoalOf(value),label).toBeNull();
 });
});

describe('the goal as a planner reads it',()=>{
 it('issues the goal\'s records as the unit\'s first handles, employment first, and holds no record id',()=>{
  const table=new HandleTable(RUN,0);
  const view=goalView(HALF_DAY,table);
  expect(view).toEqual({intent:'apply',employment:'H1-'+table.tag,leaveType:'H2-'+table.tag,startDate:'2027-03-10',endDate:'2027-03-10',durationType:'half_day_pm'});
  expect(table.resolve('employment',view.employment)).toEqual({ok:true,id:EMPLOYMENT});
  expect(table.resolve('leave_type',view.leaveType)).toEqual({ok:true,id:TYPE});
  const cancel=new HandleTable(RUN,3),cancelView=goalView(CANCEL,cancel);
  expect(cancelView).toEqual({intent:'cancel',employment:'H1-'+cancel.tag,leaveRequest:'H2-'+cancel.tag});
  for(const text of [JSON.stringify(view),JSON.stringify(cancelView)]){expect(text).not.toMatch(RAW_ID_PATTERN);expect(text).toMatch(/"H1-/);}
  expect(goalView(APPLY,new HandleTable(RUN,0))).not.toHaveProperty('durationType');
 });
});

describe('the goal fence',()=>{
 const application={employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-08',endDate:'2027-03-09'};
 it('lets an application\'s goal preview and apply exactly as chosen, and read its own balance',()=>{
  expect(GOAL_CHANGES).toEqual({apply:{preview:'leave.preview_application',change:'leave.apply'},cancel:{preview:null,change:'leave.cancel_own_request'}});
  expect(goalFence(APPLY,'preview','leave.preview_application',application)).toBeNull();
  expect(goalFence(APPLY,'run','leave.apply',application)).toBeNull();
  expect(goalFence(APPLY,'run','leave.apply',{...application,employmentId:EMPLOYMENT.toUpperCase(),leaveTypeId:TYPE.toUpperCase()})).toBeNull();
  expect(goalFence(APPLY,'read','leave.balance',{employmentId:EMPLOYMENT})).toBeNull();
  expect(goalFence(HALF_DAY,'run','leave.apply',{employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-10',endDate:'2027-03-10',durationType:'half_day_pm'}))
   .toBeNull();
  expect(goalProjection(APPLY,'run','leave.apply')).toEqual(application);
 });
 it('refuses every other step of an application\'s run as off_goal',()=>{
  const half={employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-10',endDate:'2027-03-10'};
  const cases:[string,StoredGoal,'read'|'preview'|'run',string,Record<string,unknown>][]=[
   ['other dates',APPLY,'run','leave.apply',{...application,endDate:'2027-03-12'}],
   ['a day earlier',APPLY,'preview','leave.preview_application',{...application,startDate:'2027-03-07'}],
   ['another type',APPLY,'run','leave.apply',{...application,leaveTypeId:OTHER_TYPE}],
   ['another employment',APPLY,'preview','leave.preview_application',{...application,employmentId:OTHER_EMPLOYMENT}],
   ['a remark the person did not type on the card',APPLY,'run','leave.apply',{...application,remark:'Fictional remark'}],
   ['a key left out',APPLY,'run','leave.apply',{employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-03-08'}],
   ['a half-day goal whose step leaves durationType out',HALF_DAY,'run','leave.apply',half],
   ['a half-day goal whose preview leaves durationType out',HALF_DAY,'preview','leave.preview_application',half],
   ['the other half of the day',HALF_DAY,'run','leave.apply',{...half,durationType:'half_day_am'}],
   ['a full day added to a goal that named none',APPLY,'run','leave.apply',{...application,durationType:'full_day'}],
   ['a value that is not a string',APPLY,'run','leave.apply',{...application,startDate:20270308}],
   ['the preview contract as the change',APPLY,'run','leave.preview_application',application],
   ['the change contract as a preview',APPLY,'preview','leave.apply',application],
   ['cancelling a request under an application',APPLY,'run','leave.cancel_own_request',{leaveRequestId:REQUEST}],
   ['editing a request',APPLY,'run','leave.edit_own_request',{leaveRequestId:REQUEST}],
   ['asking to cancel a request',APPLY,'run','leave.request_cancellation',{leaveRequestId:REQUEST}],
   ['another employment\'s balance',APPLY,'read','leave.balance',{employmentId:OTHER_EMPLOYMENT}],
   ['a balance read with an extra key',APPLY,'read','leave.balance',{employmentId:EMPLOYMENT,asOf:'2027-03-08'}],
   ['a read no goal names',APPLY,'read','leave.team_away',{employmentId:EMPLOYMENT}],
  ];
  for(const [label,goal,tool,contract,input] of cases)expect(goalFence(goal,tool,contract,input),label).toBe('off_goal');
 });
 it('lets a cancellation\'s goal withdraw its own request and nothing else: leave.apply is off_goal whatever the dates',()=>{
  expect(goalFence(CANCEL,'run','leave.cancel_own_request',{leaveRequestId:REQUEST})).toBeNull();
  expect(goalFence(CANCEL,'run','leave.cancel_own_request',{leaveRequestId:REQUEST.toUpperCase()})).toBeNull();
  expect(goalFence(CANCEL,'read','leave.balance',{employmentId:EMPLOYMENT})).toBeNull();
  const dates:[string,string][]=[['2027-03-08','2027-03-09'],['2027-01-01','2027-01-01'],['2026-12-31','2027-12-31']];
  expect(dates.length).toBe(3);
  for(const [startDate,endDate] of dates){
   for(const durationType of [undefined,'full_day','half_day_am']){
    const input={employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate,endDate,...(durationType?{durationType}:{})};
    expect(goalFence(CANCEL,'run','leave.apply',input),startDate+' '+String(durationType)).toBe('off_goal');
    expect(goalFence(CANCEL,'preview','leave.preview_application',input),startDate+' '+String(durationType)).toBe('off_goal');
   }
  }
  for(const [label,tool,contract,input] of [
   ['another request','run','leave.cancel_own_request',{leaveRequestId:OTHER_REQUEST}],
   ['the request with an extra key','run','leave.cancel_own_request',{leaveRequestId:REQUEST,reason:'Fictional reason'}],
   ['the request as a preview','preview','leave.cancel_own_request',{leaveRequestId:REQUEST}],
   ['editing the request','run','leave.edit_own_request',{leaveRequestId:REQUEST}],
   ['asking to cancel approved leave','run','leave.request_cancellation',{leaveRequestId:REQUEST}],
  ] as [string,'read'|'preview'|'run',string,Record<string,unknown>][])expect(goalFence(CANCEL,tool,contract,input),label).toBe('off_goal');
 });
});

/** The planner's input for a goal and the steps recorded so far. */
function inputFor(goal:StoredGoal,steps:readonly Partial<AgentStepView>[],resumed:PlannerInput['resumed']=null,stepsDone=steps.length){
 const table=new HandleTable(RUN,stepsDone);
 const view=goalView(goal,table);
 const input:PlannerInput={skill:SKILL,goal:view,steps:steps.map((step,index)=>({seq:index+1,tool:'read',contract:null,state:'done',answer:null,reason:null,...step})),
  last:null,resumed};
 return {table,view,input};
}
/** The decision resolved through the unit's table, as the runner does, then fenced. */
function fenced(goal:StoredGoal,table:HandleTable,decision:PlannerDecision){
 if(decision.tool==='finish')throw Error('expected a step');
 expect(holdsRawId(decision)).toBe(false);
 const resolved=resolveDecision(table,decision,decision.name,decision.input);
 if(!resolved.ok)throw Error('refused '+resolved.code);
 return {resolved:resolved.input,fence:goalFence(goal,decision.tool,decision.name,resolved.input)};
}

describe('the procedure planner',()=>{
 it('applies: reads the balance, previews, applies, then finishes, naming records by the goal\'s handles only',async()=>{
  const steps:Partial<AgentStepView>[]=[];
  const proposed:PlannerDecision[]=[];
  for(let turn=0;turn<3;turn++){
   const {table,view,input}=inputFor(APPLY,steps);
   const decision=await procedurePlanner().next(input);
   proposed.push(decision);
   const {resolved,fence}=fenced(APPLY,table,decision);
   expect(fence,'step '+turn).toBeNull();
   if(decision.tool==='finish')throw Error('unreachable');
   expect(decision.input.employmentId).toBe(view.employment);
   expect(String(decision.input.employmentId)).toMatch(HANDLE_PATTERN);
   expect(resolved.employmentId).toBe(EMPLOYMENT);
   steps.push({tool:decision.tool,contract:decision.name,state:'done',answer:decision.tool==='run'?'ask_me':null});
  }
  expect(proposed.map(decision=>decision.tool==='finish'?['finish']:[decision.tool,decision.name,Object.keys(decision.input).sort().join(',')])).toEqual([
   ['read','leave.balance','employmentId'],
   ['preview','leave.preview_application','employmentId,endDate,leaveTypeId,startDate'],
   ['run','leave.apply','employmentId,endDate,leaveTypeId,startDate'],
  ]);
  expect(JSON.stringify(proposed)).not.toMatch(RAW_ID_PATTERN);
  // The change is prepared (a card): the next answer is finish.
  expect(procedureStep(inputFor(APPLY,steps).input)).toEqual({tool:'finish'});
 });
 it('carries a half-day goal\'s durationType into the preview and the application',()=>{
  const preview=inputFor(HALF_DAY,[{tool:'read',contract:'leave.balance',state:'done'}]);
  const decision=procedureStep(preview.input);
  expect(decision).toEqual({tool:'preview',name:'leave.preview_application',input:{employmentId:preview.view.employment,leaveTypeId:preview.view.leaveType,
   startDate:'2027-03-10',endDate:'2027-03-10',durationType:'half_day_pm'}});
  expect(fenced(HALF_DAY,preview.table,decision).fence).toBeNull();
  const apply=inputFor(HALF_DAY,[{tool:'read',contract:'leave.balance',state:'done'},{tool:'preview',contract:'leave.preview_application',state:'done'}]);
  const applied=procedureStep(apply.input);
  expect(applied).toMatchObject({tool:'run',name:'leave.apply',input:{durationType:'half_day_pm'}});
  expect(fenced(HALF_DAY,apply.table,applied).fence).toBeNull();
 });
 it('cancels: withdraws the goal\'s request, then finishes',()=>{
  const first=inputFor(CANCEL,[]);
  const decision=procedureStep(first.input);
  expect(decision).toEqual({tool:'run',name:'leave.cancel_own_request',input:{leaveRequestId:first.view.leaveRequest}});
  expect(fenced(CANCEL,first.table,decision)).toEqual({resolved:{leaveRequestId:REQUEST},fence:null});
  expect(procedureStep(inputFor(CANCEL,[{tool:'run',contract:'leave.cancel_own_request',state:'done',answer:'ask_me'}]).input)).toEqual({tool:'finish'});
 });
 it('finishes after a refused step, a prepared change or a wake, and asks again for an interrupted step',()=>{
  const read={tool:'read',contract:'leave.balance',state:'done'};
  const finishes:[string,StoredGoal,Partial<AgentStepView>[],PlannerInput['resumed']][]=[
   ['a refused preview',APPLY,[read,{tool:'preview',contract:'leave.preview_application',state:'refused',reason:'no_days_in_range'}],null],
   ['a refused read',APPLY,[{...read,state:'refused',reason:'subject_outside'}],null],
   ['a refused withdrawal',CANCEL,[{tool:'run',contract:'leave.cancel_own_request',state:'refused',reason:'not_pending'}],null],
   ['a change committed after a wake',APPLY,[read,{tool:'preview',contract:'leave.preview_application',state:'done'},{tool:'commit',contract:'leave.apply',state:'done'}],null],
   ['a woken run',APPLY,[read],{state:'declined',closedReason:null,receiptKind:null}],
   ['a woken cancellation',CANCEL,[],{state:'committed',closedReason:null,receiptKind:'leave_request'}],
  ];
  for(const [label,goal,steps,resumed] of finishes)expect(procedureStep(inputFor(goal,steps,resumed).input),label).toEqual({tool:'finish'});
  // A lost worker left the preview failed (interrupted): the procedure asks for it again.
  const again=inputFor(APPLY,[read,{tool:'preview',contract:'leave.preview_application',state:'failed',reason:'interrupted'}]);
  expect(procedureStep(again.input)).toMatchObject({tool:'preview',name:'leave.preview_application'});
  // A goal view missing what its intent needs: nothing to do.
  const {input}=inputFor(APPLY,[]);
  expect(procedureStep({...input,goal:{intent:'apply',employment:input.goal.employment}})).toEqual({tool:'finish'});
  expect(procedureStep({...input,goal:{intent:'cancel',employment:input.goal.employment}})).toEqual({tool:'finish'});
 });
});
