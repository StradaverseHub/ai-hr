/** Board 1d8bcf8e — the address of Attendance > Approve On Behalf (lib/attendance-on-behalf-query.ts): what it may ask for, what
 *  each step on the page changes in it, where a decision may return to, and who a level asks next. */
import {describe,expect,it} from 'vitest';
import {ON_BEHALF_APPROVE_PATH as PATH,OnBehalfQueryError,onBehalfHref,onBehalfReturnHref,parseOnBehalfQuery} from '../lib/attendance-on-behalf-query';
import {attendanceAskedAfter} from '../lib/attendance-source-turn';

const A='0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',B='1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',R='2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',S='3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const FULL={approver:'Ana',employee:'EMP-1',type:'self_overtime',from:'2026-12-01',to:'2026-12-31',waiting:'7',after:A,open:B,rowAfter:R,review:S};
const at=(href:string)=>Object.fromEntries(new URL(href,'https://example.invalid').searchParams);

describe('reading the address',()=>{
 it('reads every part, and an address is the same after one round',()=>{
  const query=parseOnBehalfQuery(FULL);
  expect(query).toMatchObject({filters:{approver:'Ana',employee:'EMP-1',type:'self_overtime',from:'2026-12-01',to:'2026-12-31',waiting:7},approvers:{after:A},requests:{after:R},open:B,review:S});
  expect(at(onBehalfHref(query))).toEqual(FULL);
  expect(onBehalfHref(parseOnBehalfQuery({}))).toBe(PATH);
 });
 it.each([{type:'leave'},{from:'2026-02-30'},{from:'01-12-2026'},{from:'2026-12-02',to:'2026-12-01'},{waiting:'5'},{waiting:'-7'},{waiting:'7.0'},{open:'someone'},{open:A,review:'1'},{approver:'x'.repeat(101)},{approver:['Ana','Ben']},{open:[A,B]}] as Record<string,string|string[]>[])('refuses %j instead of leaving it out',sp=>{
  expect(()=>parseOnBehalfQuery(sp)).toThrow(OnBehalfQueryError);
 });
 it('empty fields are no filter, and nothing is reviewed or paged without an open approver',()=>{
  expect(parseOnBehalfQuery({approver:' ',type:'',from:'',waiting:'',review:R,rowAfter:R})).toMatchObject({filters:{approver:undefined,type:undefined,from:undefined,waiting:undefined},requests:{},open:undefined,review:undefined});
 });
});

describe('the steps of the page',()=>{
 const query=parseOnBehalfQuery(FULL),{open:_open,rowAfter:_row,review:_review,...outside}=FULL;
 it('opening another approver starts their list and closes the review; closing leaves the filters and the page',()=>{
  expect(at(onBehalfHref(query,{open:A}))).toEqual({...outside,open:A});
  expect(at(onBehalfHref(query,{open:null}))).toEqual(outside);
 });
 it('reviewing another request, or none, keeps the place',()=>{
  expect(at(onBehalfHref(query,{review:R}))).toEqual({...FULL,review:R});
  const {review:_gone,...rest}=FULL;
  expect(at(onBehalfHref(query,{review:null}))).toEqual(rest);
 });
 it('another page of requests closes the review; another page of approvers closes the approver',()=>{
  expect(at(onBehalfHref(query,{requests:{before:S}}))).toEqual({...outside,open:B,rowBefore:S});
  const {after:_after,...filters}=outside;
  expect(at(onBehalfHref(query,{approvers:{before:A},open:null}))).toEqual({...filters,before:A});
 });
});

describe('where a decision returns to',()=>{
 it('the posted view, without the request that was decided',()=>{
  const {review:_review,...rest}=FULL;
  expect(at(onBehalfReturnHref(`${PATH}?${new URLSearchParams(FULL)}`,A))).toEqual(rest);
  expect(onBehalfReturnHref(PATH,A)).toBe(PATH);
 });
 it.each([undefined,null,'','/approvals','https://example.invalid'+PATH,`//example.invalid${PATH}`,`${PATH}/../../admin`,`${PATH}x?open=${A}`,`${PATH}?open=nobody`,`${PATH}?open=${A}&open=${B}`,`${PATH}?type=leave`,`${PATH}?approver=${'x'.repeat(3000)}`,{path:PATH}])('anything else opens the approver on this page: %j',raw=>{
  expect(onBehalfReturnHref(raw,B)).toBe(`${PATH}?open=${B}`);
 });
 it('keeps only what the page knows',()=>{
  expect(onBehalfReturnHref(`${PATH}?open=${A}&toast=Done&error=x&next=%2Fadmin`,B)).toBe(`${PATH}?open=${A}`);
 });
});

describe('who a level still asks after an approval',()=>{
 const stage=(mode:string,extra={})=>({mode,...extra,approvers:[{slot:'0:0',sourceIndex:0},{slot:'0:1',sourceIndex:0},{slot:'0:2',sourceIndex:1}]});
 const done=(...slots:string[])=>slots.map(participantSlot=>({participantSlot,decision:'approved'}));
 it('any one: nobody',()=>expect(attendanceAskedAfter(stage('any_one'),'0:0',[],4)).toEqual([]));
 it('in order: the next one',()=>{
  expect(attendanceAskedAfter(stage('sequential'),'0:0',[],4)).toEqual(['0:1']);
  expect(attendanceAskedAfter(stage('sequential'),'0:2',done('0:0','0:1'),4)).toEqual([]);
 });
 it('everyone: all who have not decided, at once; one after another in the earlier version',()=>{
  expect(attendanceAskedAfter(stage('all_required'),'0:1',[],4)).toEqual(['0:0','0:2']);
  expect(attendanceAskedAfter(stage('all_required'),'0:0',[],3)).toEqual(['0:1']);
  expect(attendanceAskedAfter(stage('all_required'),'0:2',done('0:0','0:1'),4)).toEqual([]);
 });
 it('source by source: the rest of this source, then the next one',()=>{
  expect(attendanceAskedAfter(stage('any_one',{sequentialSources:true}),'0:0',[],4)).toEqual(['0:2']);
  expect(attendanceAskedAfter(stage('all_required',{sequentialSources:true}),'0:0',[],4)).toEqual(['0:1']);
  expect(attendanceAskedAfter(stage('any_one',{sequentialSources:true}),'0:2',done('0:1'),4)).toEqual([]);
 });
});
