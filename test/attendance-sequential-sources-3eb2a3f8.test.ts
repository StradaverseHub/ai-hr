// Board 3eb2a3f8: Approval Mode (how many) and Sequential approval by approver source (in what order). Pure checks of
// the configuration parser, the read projections and the editor's opening of stored Sequential levels. The database
// owner (migration 10340) is exercised in test/attendance-sequential-sources-db-3eb2a3f8.test.ts. Fictional data only.
import {describe,expect,it} from 'vitest';
import {parseAttendanceV4Route,resolveAttendanceV4Route,attendanceV4LevelProgress,attendanceV4EditorLevels,type AttendanceV4Level,type AttendanceV4Route} from '../lib/attendance-workflow-v4';
import type {AttendanceV3Identity,AttendanceV3ParticipantDecision} from '../lib/attendance-workflow-v3';
import {attendanceSourceTurn,attendanceModeLabelKey,attendanceStageBySource} from '../lib/attendance-source-turn';
import {recordedAttendanceProgress,attendanceLevelStatuses,attendanceRouteLevelStatuses} from '../lib/attendance-progress';
import type {AttendanceResolvedStage} from '../lib/attendance-workflow';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const identity=(n:number):AttendanceV3Identity=>({employmentId:uuid(n),personId:uuid(n+100),userId:uuid(n+200),name:`Fictional ${n}`});
const applicant=identity(1),superior=identity(2),x=identity(3),y=identity(4),z=identity(5);
const resolver={superior:async()=>({ok:true as const,identity:superior}),selectedEmployee:async(id:string)=>({ok:true as const,identity:[x,y,z].find(p=>p.employmentId===id)!}),hasHrAlternative:async()=>true,ccAddress:async(actor:AttendanceV3Identity)=>`fictional-${actor.employmentId}@example.com`};
const level=(patch:Partial<AttendanceV4Level>={}):AttendanceV4Level=>({name:'Level 1',mode:'any_one',sources:[{kind:'specific_employee',employmentIds:[x.employmentId,y.employmentId]},{kind:'direct_manager',depth:1}],hrAlternative:false,...patch});
const route=(...stages:AttendanceV4Level[]):AttendanceV4Route=>({routingVersion:4,stages,cc:[]});
const evidence=(slot:string,actor:AttendanceV3Identity,decision:'approved'|'rejected'='approved'):AttendanceV3ParticipantDecision=>({slot,decision,actualPersonId:actor.personId,actualUserId:actor.userId});
const problem=(raw:unknown)=>{try{parseAttendanceV4Route(raw);return null;}catch(error){return (error as {problem?:{code:string}}).problem?.code??'other';}};

describe('configuration: sequentialSources is its own per-level key',()=>{
 it('is kept only when ticked, and an untouched level parses exactly as before',()=>{
  expect(parseAttendanceV4Route(route(level({sequentialSources:true}))).stages[0]).toEqual({...level(),sequentialSources:true});
  const plain=parseAttendanceV4Route(route(level())).stages[0];
  expect(plain).toEqual(level());expect(plain).not.toHaveProperty('sequentialSources');
 });
 it('refuses it with Sequential Approval, with one source and with any value but true',()=>{
  expect(problem(route(level({mode:'sequential',sequentialSources:true})))).toBe('invalid_mode');
  expect(problem(route(level({sources:[{kind:'direct_manager',depth:1}],sequentialSources:true})))).toBe('invalid_source');
  for(const value of [false,'true',1,null])expect(problem(route({...level(),sequentialSources:value} as unknown as AttendanceV4Level))).toBe('invalid_level');
 });
 it('still reads a stored Sequential Approval level (stored versions and frozen requests)',()=>{
  expect(parseAttendanceV4Route(route(level({mode:'sequential'}))).stages[0].mode).toBe('sequential');
 });
 it('freezes the key with each approver\'s source in the resolved route',async()=>{
  const frozen=await resolveAttendanceV4Route(route(level({sequentialSources:true,mode:'all_required'})),applicant,resolver);
  expect(frozen.stages[0]).toMatchObject({sequentialSources:true,mode:'all_required'});
  expect(frozen.stages[0].approvers.map(a=>[a.slot,a.sourceIndex,a.employmentId])).toEqual([['0:0',0,x.employmentId],['0:1',0,y.employmentId],['0:2',1,superior.employmentId]]);
  expect((await resolveAttendanceV4Route(route(level()),applicant,resolver)).stages[0]).not.toHaveProperty('sequentialSources');
 });
});

describe('the per-source turn (read projection of the 10340 owner)',()=>{
 const stage=(mode:'any_one'|'all_required')=>({mode,sequentialSources:true,approvers:[{slot:'0:0',sourceIndex:0},{slot:'0:1',sourceIndex:0},{slot:'0:2',sourceIndex:1},{slot:'0:3',sourceIndex:2}]});
 const d=(slot:string,decision='approved')=>({participantSlot:slot,decision});
 it('any one: one approval completes a source, then only the next source is active',()=>{
  expect(attendanceSourceTurn(stage('any_one'),[])).toMatchObject({activeSource:0,activeSlots:['0:0','0:1'],complete:false});
  expect(attendanceSourceTurn(stage('any_one'),[d('0:1')])).toMatchObject({activeSource:1,activeSlots:['0:2'],notRequiredSlots:['0:0']});
  expect(attendanceSourceTurn(stage('any_one'),[d('0:1'),d('0:2')])).toMatchObject({activeSource:2,activeSlots:['0:3']});
  expect(attendanceSourceTurn(stage('any_one'),[d('0:1'),d('0:2'),d('0:3')])).toMatchObject({activeSource:null,activeSlots:[],complete:true});
 });
 it('everyone: a source waits for all its people, in any order, before the next one',()=>{
  expect(attendanceSourceTurn(stage('all_required'),[d('0:1')])).toMatchObject({activeSource:0,activeSlots:['0:0']});
  expect(attendanceSourceTurn(stage('all_required'),[d('0:1'),d('0:0')])).toMatchObject({activeSource:1,activeSlots:['0:2']});
 });
 it('a rejection at any point ends the level',()=>{
  expect(attendanceSourceTurn(stage('all_required'),[d('0:0'),d('0:1'),d('0:2','rejected')])).toMatchObject({rejected:true,complete:false,activeSlots:[]});
 });
 it('labels the two by-source modes and keeps the old labels',()=>{
  expect(attendanceModeLabelKey({mode:'any_one',sequentialSources:true})).toBe('modeAnyOneBySource');
  expect(attendanceModeLabelKey({mode:'all_required',sequentialSources:true})).toBe('modeAllRequiredBySource');
  expect(['any_one','all_required','sequential'].map(mode=>attendanceModeLabelKey({mode}))).toEqual(['modeAnyOne','modeAllRequired','modeSequential']);
  expect(attendanceStageBySource({mode:'sequential',sequentialSources:true})).toBe(false);
 });
});

describe('frozen level progress',()=>{
 it('accepts decisions only from the source whose turn it was',async()=>{
  const frozen=(await resolveAttendanceV4Route(route(level({sequentialSources:true})),applicant,resolver)).stages[0];
  expect(attendanceV4LevelProgress(frozen,[],0)).toEqual({complete:false,rejected:false,pendingSlots:['0:0','0:1']});
  expect(attendanceV4LevelProgress(frozen,[evidence('0:1',y)],0)).toEqual({complete:false,rejected:false,pendingSlots:['0:2']});
  expect(attendanceV4LevelProgress(frozen,[evidence('0:1',y),evidence('0:2',superior)],0)).toEqual({complete:true,rejected:false,pendingSlots:[]});
  expect(()=>attendanceV4LevelProgress(frozen,[evidence('0:2',superior)],0)).toThrow();
  expect(()=>attendanceV4LevelProgress(frozen,[evidence('0:1',y),evidence('0:0',x)],0)).toThrow();
  expect(attendanceV4LevelProgress(frozen,[evidence('0:0',x,'rejected')],0)).toEqual({complete:true,rejected:true,pendingSlots:[]});
 });
 it('leaves a level without the key on its previous rule',async()=>{
  const frozen=(await resolveAttendanceV4Route(route(level({mode:'all_required'})),applicant,resolver)).stages[0];
  expect(attendanceV4LevelProgress(frozen,[evidence('0:2',superior)],0)).toEqual({complete:false,rejected:false,pendingSlots:['0:0','0:1']});
 });
});

describe('progress screens',()=>{
 const person=(n:number,slot:string,sourceIndex:number)=>({kind:'specific_employee' as const,name:`Fictional ${n}`,employmentId:uuid(n),personId:uuid(n+100),slot,sourceIndex});
 const stages=(bySource:boolean):AttendanceResolvedStage[]=>[{name:'Level 1',mode:'any_one',...(bySource?{sequentialSources:true}:{}),approvers:[person(3,'0:0',0),person(4,'0:1',0),person(5,'0:2',1)]},{name:'Level 2',mode:'any_one',approvers:[person(6,'1:0',0)]}];
 const identities=new Map([3,4,5,6].map(n=>[uuid(n),{employeeCode:`C${n}`,eligible:true}]));
 it('names only the active source as next approvers, and keeps the level pending after source 1',()=>{
  const flow={routingVersion:4,currentStage:0,stages:stages(true),decisions:[],participantDecisions:[] as {stageIndex:number;participantSlot:string;decision:string;actualPersonId:string}[]};
  expect(recordedAttendanceProgress(flow,'pending',identities)).toMatchObject({state:'pending',sequentialSources:true,next:[{name:'Fictional 3'},{name:'Fictional 4'}]});
  flow.participantDecisions=[{stageIndex:0,participantSlot:'0:1',decision:'approved',actualPersonId:uuid(104)}];
  expect(recordedAttendanceProgress(flow,'pending',identities).next.map(a=>a.name)).toEqual(['Fictional 5']);
  expect(attendanceLevelStatuses(flow,'pending')[0].participants.map(p=>p.status)).toEqual(['not_required','approved','pending_approval']);
  // Without the key an any-one level is finished by that first approval, as before.
  expect(recordedAttendanceProgress({...flow,stages:stages(false)},'pending',identities).next).toEqual([]);
 });
 it('shows the first source pending and later sources waiting before Submit',()=>{
  expect(attendanceRouteLevelStatuses(stages(true))[0].participants.map(p=>p.status)).toEqual(['pending_approval','pending_approval','waiting_previous']);
  expect(attendanceRouteLevelStatuses(stages(false))[0].participants.map(p=>p.status)).toEqual(['pending_approval','pending_approval','pending_approval']);
 });
});

describe('editor opening of a stored Sequential Approval level (owner decisions D1/D2)',()=>{
 it('becomes Everyone needs to approve, sources one by one, with a multi-person named source split in order',()=>{
  const stored:AttendanceV4Level[]=[level({mode:'sequential',escalateAfterDays:3}),level({mode:'any_one'})];
  const opened=attendanceV4EditorLevels(stored);
  expect(opened).toMatchObject({converted:[0],split:true});
  expect(opened.levels[0]).toEqual({name:'Level 1',mode:'all_required',sequentialSources:true,hrAlternative:false,escalateAfterDays:3,
   sources:[{kind:'specific_employee',employmentIds:[x.employmentId]},{kind:'specific_employee',employmentIds:[y.employmentId]},{kind:'direct_manager',depth:1}]});
  expect(opened.levels[1]).toBe(stored[1]);
  // The opened form is a valid configuration that keeps one person at a time in the same order.
  expect(()=>parseAttendanceV4Route(route(opened.levels[0],level({sources:[{kind:"direct_manager",depth:2}]})))).not.toThrow();
 });
 it('a single-person Sequential level needs no tick; an HR alternative is kept',()=>{
  const opened=attendanceV4EditorLevels([level({mode:'sequential',sources:[{kind:'direct_manager',depth:1}],hrAlternative:true})]);
  expect(opened).toMatchObject({converted:[0],split:false});
  expect(opened.levels[0]).toEqual({name:'Level 1',mode:'all_required',sources:[{kind:'direct_manager',depth:1}],hrAlternative:true});
 });
 it('leaves a workflow without Sequential levels untouched',()=>{
  const stored=[level(),level({mode:'all_required',sequentialSources:true})];
  expect(attendanceV4EditorLevels(stored)).toEqual({levels:stored,converted:[],split:false});
 });
});
