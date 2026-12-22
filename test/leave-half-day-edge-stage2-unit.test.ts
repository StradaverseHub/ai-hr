/**
 * b19e17cd Stage 2 — the half day on the edge of a multi-day leave, as the calendars, My Team and the assistant's
 * agent goal see it. No database. Expected values are written out by hand.
 */
import {describe,expect,it} from 'vitest';
import {halfDayEdgePillPieces} from '../lib/leave-half-day-edge-pill';
import {displayedLeavePresence} from '../core/leave-edge-presence';
import {myTeamLeaveOn,myTeamTodayLeaveFlags,type MyTeamProjectedLeave} from '../lib/my-team-leave-day';
import {goalFence,goalProjection,goalView,storedGoalOf} from '../core/agent-run/goal';
import {HandleTable} from '../core/agent-run/handles';
import type {StoredGoal} from '../core/agent-run/planner-contract';
import {agentPlannerRequest} from '../lib/ai/agent-planner-policy';

describe('the leave calendar pill of a half-day-edge request',()=>{
 it('draws the first-day half as an afternoon piece and the rest as full days',()=>{
  expect(halfDayEdgePillPieces({startDate:'2027-01-13',endDate:'2027-01-20',halfDayEdgeDays:[{date:'2027-01-13',half:'pm'}]}))
   .toEqual([{startDate:'2027-01-13',endDate:'2027-01-13',half:'pm'},{startDate:'2027-01-14',endDate:'2027-01-20',half:null}]);
 });
 it('draws the last-day half as a morning piece after the full days',()=>{
  expect(halfDayEdgePillPieces({startDate:'2027-02-03',endDate:'2027-02-10',halfDayEdgeDays:[{date:'2027-02-10',half:'am'}]}))
   .toEqual([{startDate:'2027-02-03',endDate:'2027-02-09',half:null},{startDate:'2027-02-10',endDate:'2027-02-10',half:'am'}]);
 });
 it('draws both ends as three pieces, and two consecutive dates as two',()=>{
  const both=[{date:'2027-01-13',half:'pm' as const},{date:'2027-01-20',half:'am' as const}];
  expect(halfDayEdgePillPieces({startDate:'2027-01-13',endDate:'2027-01-20',halfDayEdgeDays:both})).toEqual([
   {startDate:'2027-01-13',endDate:'2027-01-13',half:'pm'},{startDate:'2027-01-14',endDate:'2027-01-19',half:null},{startDate:'2027-01-20',endDate:'2027-01-20',half:'am'}]);
  expect(halfDayEdgePillPieces({startDate:'2027-01-14',endDate:'2027-01-15',halfDayEdgeDays:[{date:'2027-01-14',half:'pm'},{date:'2027-01-15',half:'am'}]})).toEqual([
   {startDate:'2027-01-14',endDate:'2027-01-14',half:'pm'},{startDate:'2027-01-15',endDate:'2027-01-15',half:'am'}]);
  // Runs of the same request approved by date: each shows only the end it holds.
  expect(halfDayEdgePillPieces({startDate:'2027-01-13',endDate:'2027-01-15',halfDayEdgeDays:both})).toEqual([
   {startDate:'2027-01-13',endDate:'2027-01-13',half:'pm'},{startDate:'2027-01-14',endDate:'2027-01-15',half:null}]);
  expect(halfDayEdgePillPieces({startDate:'2027-01-18',endDate:'2027-01-20',halfDayEdgeDays:both})).toEqual([
   {startDate:'2027-01-18',endDate:'2027-01-19',half:null},{startDate:'2027-01-20',endDate:'2027-01-20',half:'am'}]);
  expect(halfDayEdgePillPieces({startDate:'2027-01-18',endDate:'2027-01-19',halfDayEdgeDays:both})).toEqual([{startDate:'2027-01-18',endDate:'2027-01-19',half:null}]);
 });
 it('crosses a month end by the calendar',()=>{
  expect(halfDayEdgePillPieces({startDate:'2027-01-31',endDate:'2027-02-02',halfDayEdgeDays:[{date:'2027-01-31',half:'pm'}]}))
   .toEqual([{startDate:'2027-01-31',endDate:'2027-01-31',half:'pm'},{startDate:'2027-02-01',endDate:'2027-02-02',half:null}]);
  expect(halfDayEdgePillPieces({startDate:'2028-02-27',endDate:'2028-03-01',halfDayEdgeDays:[{date:'2028-03-01',half:'am'}]}))
   .toEqual([{startDate:'2028-02-27',endDate:'2028-02-29',half:null},{startDate:'2028-03-01',endDate:'2028-03-01',half:'am'}]);
 });
 it('leaves a run without the edge date, a one-date run and a request without a half day as they are',()=>{
  // A per-date run of the same request that does not hold the half day.
  expect(halfDayEdgePillPieces({startDate:'2027-01-18',endDate:'2027-01-20',halfDayEdgeDays:[{date:'2027-01-13',half:'pm'}]}))
   .toEqual([{startDate:'2027-01-18',endDate:'2027-01-20',half:null}]);
  // A run of the last date alone is that half only (a last-day half stays the morning, even at a run's start).
  expect(halfDayEdgePillPieces({startDate:'2027-02-10',endDate:'2027-02-10',halfDayEdgeDays:[{date:'2027-02-10',half:'am'}]}))
   .toEqual([{startDate:'2027-02-10',endDate:'2027-02-10',half:'am'}]);
  expect(halfDayEdgePillPieces({startDate:'2027-01-13',endDate:'2027-01-20',halfDayEdgeDays:[]}))
   .toEqual([{startDate:'2027-01-13',endDate:'2027-01-20',half:null}]);
  expect(halfDayEdgePillPieces({startDate:'2027-01-13',endDate:'2027-01-20'})).toEqual([{startDate:'2027-01-13',endDate:'2027-01-20',half:null}]);
 });
});

describe('the displayed presence of a date',()=>{
 it('is a half day only for a full-day row on an edge date',()=>{
  expect(displayedLeavePresence('full_day',true)).toBe('part_day');
  expect(displayedLeavePresence('full_day',false)).toBe('full_day');
  expect(displayedLeavePresence('full_day',undefined)).toBe('full_day');
  expect(displayedLeavePresence('part_day',true)).toBe('part_day');
  expect(displayedLeavePresence('part_day',false)).toBe('part_day');
 });
});

describe('My Team on an edge date',()=>{
 const edgeRequest:MyTeamProjectedLeave={requestId:'r1',employmentId:'e1',leaveTypeId:'t1',code:'ANNUAL',name:'Annual Leave',color:null,session:'full_day',
  fromTime:null,toTime:null,dates:[{date:'2027-01-13',days:0.5,status:'approved',session:'PM'},{date:'2027-01-14',days:1,status:'approved'}]};
 const singleHalf:MyTeamProjectedLeave={requestId:'r2',employmentId:'e2',leaveTypeId:'t1',code:null,name:'Annual Leave',color:null,session:'AM',
  fromTime:null,toTime:null,dates:[{date:'2027-01-13',days:0.5,status:'approved'}]};
 const pendingEdge:MyTeamProjectedLeave={...edgeRequest,requestId:'r3',employmentId:'e3',dates:[{date:'2027-01-13',days:0.5,status:'pending',session:'PM'}]};
 const bothEnds:MyTeamProjectedLeave={...edgeRequest,requestId:'r4',employmentId:'e4',dates:[{date:'2027-01-13',days:0.5,status:'approved',session:'PM'},
  {date:'2027-01-14',days:1,status:'approved'},{date:'2027-01-15',days:0.5,status:'approved',session:'AM'}]};
 const all=[edgeRequest,singleHalf,pendingEdge,bothEnds];
 it('with both ends half the start is the afternoon and the end the morning, each half-day leave',()=>{
  const shown=(date:string)=>{const day=myTeamLeaveOn(all,'e4',date);return [day.map(l=>[l.session,l.days]),myTeamTodayLeaveFlags(day)];};
  expect(shown('2027-01-13')).toEqual([[['PM',0.5]],{onLeave:false,halfDayLeave:true}]);
  expect(shown('2027-01-14')).toEqual([[['full_day',1]],{onLeave:true,halfDayLeave:false}]);
  expect(shown('2027-01-15')).toEqual([[['AM',0.5]],{onLeave:false,halfDayLeave:true}]);
 });
 it('the edge date is the afternoon half, counted as half-day leave and not as on leave',()=>{
  const day=myTeamLeaveOn(all,'e1','2027-01-13');
  expect(day).toEqual([{requestId:'r1',leaveTypeId:'t1',code:'ANNUAL',name:'Annual Leave',color:null,status:'approved',session:'PM',days:0.5,fromTime:null,toTime:null}]);
  expect(myTeamTodayLeaveFlags(day)).toEqual({onLeave:false,halfDayLeave:true});
 });
 it('the next date is a full day, on leave',()=>{
  const day=myTeamLeaveOn(all,'e1','2027-01-14');
  expect(day.map(l=>[l.session,l.days])).toEqual([['full_day',1]]);
  expect(myTeamTodayLeaveFlags(day)).toEqual({onLeave:true,halfDayLeave:false});
 });
 it('a single half day keeps its own session, and pending leave raises no flag',()=>{
  expect(myTeamLeaveOn(all,'e2','2027-01-13').map(l=>[l.session,l.code])).toEqual([['AM','']]);
  expect(myTeamTodayLeaveFlags(myTeamLeaveOn(all,'e2','2027-01-13'))).toEqual({onLeave:false,halfDayLeave:true});
  expect(myTeamTodayLeaveFlags(myTeamLeaveOn(all,'e3','2027-01-13'))).toEqual({onLeave:false,halfDayLeave:false});
  expect(myTeamLeaveOn(all,'e1','2027-01-15')).toEqual([]);
 });
});

describe('the assistant agent goal with a half day on its edge',()=>{
 const RUN='7d3e2c1b-0a9f-4e8d-8c7b-6a5f4e3d2c1b';
 const EMPLOYMENT='e0e0e0e0-1111-4111-8111-11111111111e',TYPE='a0a0a0a0-3333-4333-8333-33333333333a';
 const EDGE:StoredGoal={intent:'apply',employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-01-13',endDate:'2027-01-20',halfDayEdge:'first'};
 const PLAIN:StoredGoal={intent:'apply',employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-01-13',endDate:'2027-01-20'};
 it('a stored goal keeps first, last or both, and refuses anything else',()=>{
  expect(storedGoalOf({goal:EDGE,planner:'model'})).toEqual({goal:EDGE,planner:'model'});
  expect(storedGoalOf({goal:{...EDGE,halfDayEdge:'last'},planner:'procedure'})?.goal.halfDayEdge).toBe('last');
  expect(storedGoalOf({goal:{...EDGE,halfDayEdge:'both'},planner:'model'})?.goal.halfDayEdge).toBe('both');
  for(const bad of ['middle','AM','',null])expect(storedGoalOf({goal:{...EDGE,halfDayEdge:bad},planner:'model'}),String(bad)).toBeNull();
 });
 it('the fence wants the goal\'s own half day: never dropped, never added',()=>{
  const step={employmentId:EMPLOYMENT,leaveTypeId:TYPE,startDate:'2027-01-13',endDate:'2027-01-20'};
  expect(goalProjection(EDGE,'run','leave.apply')).toEqual({...step,halfDayEdge:'first'});
  expect(goalFence(EDGE,'run','leave.apply',{...step,halfDayEdge:'first'})).toBeNull();
  expect(goalFence(EDGE,'preview','leave.preview_application',{...step,halfDayEdge:'first'})).toBeNull();
  expect(goalFence(EDGE,'run','leave.apply',step)).toBe('off_goal');
  expect(goalFence(EDGE,'run','leave.apply',{...step,halfDayEdge:'last'})).toBe('off_goal');
  expect(goalFence(PLAIN,'run','leave.apply',{...step,halfDayEdge:'first'})).toBe('off_goal');
  expect(goalFence(PLAIN,'run','leave.apply',step)).toBeNull();
  // Both ends is its own value: neither end alone satisfies it, and it does not satisfy a goal of one end.
  const both:StoredGoal={...EDGE,halfDayEdge:'both'};
  expect(goalFence(both,'run','leave.apply',{...step,halfDayEdge:'both'})).toBeNull();
  expect(goalFence(both,'run','leave.apply',{...step,halfDayEdge:'first'})).toBe('off_goal');
  expect(goalFence(EDGE,'run','leave.apply',{...step,halfDayEdge:'both'})).toBe('off_goal');
 });
 it('the planner reads the goal\'s half day, and the provider capture accepts it',()=>{
  const view=goalView(EDGE,new HandleTable(RUN,0));
  expect(view.halfDayEdge).toBe('first');
  const source={skill:'leave.apply_for_me',goal:view,offer:[{tool:'preview',name:'leave.preview_application'},{tool:'run',name:'leave.apply'}],steps:[],last:null,resumed:null};
  const request=agentPlannerRequest(source);
  expect(JSON.parse(request.user).goal.halfDayEdge).toBe('first');
  expect(JSON.parse(agentPlannerRequest({...source,goal:goalView({...EDGE,halfDayEdge:'both'},new HandleTable(RUN,0))}).user).goal.halfDayEdge).toBe('both');
  expect((request.tool.parameters as unknown as {properties:{input:{anyOf:{properties:Record<string,{enum?:unknown[]}>}[]}}}).properties.input.anyOf[0].properties.halfDayEdge.enum)
   .toEqual(['first','last','both',null]);
 });
});
