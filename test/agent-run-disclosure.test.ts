/** AI-native rebuild, slice S4 with S6b's policy — what of a read or preview reply the agent runner's planner reads
 * (core/tool-catalogue/disclose.ts). No database: the real Leave contracts' declared outputs, the kernel's own output
 * classes (applyOutputClasses, which seals figures, personal facts and type names), the harness's ledger and S6b's
 * policy, built as test/helpers/turn-disclosure.ts builds a turn's. Fictional values only.
 *
 *  - a type name the marks release goes on; a name a type marked sensitive shows, and a name the marks do not know, is
 *    the ledger's one placeholder for that name, the same for every row and field of the unit;
 *  - a strict policy releases no type name and withholds every name field, whatever its class;
 *  - no policy, a malformed one, a read that throws or answers something malformed: closed (strict, no type name);
 *  - figures leave as a placeholder and a band; a personal fact about another person is withheld; a caller's own
 *    record keeps its minimum facts, its decider's name withheld; identifiers are screened from every string;
 *  - a record id, an owner's sentence and a value not as declared stay held;
 *  - a refusal passes as the fixed tool gave it, and a fixed tool other than read or preview discloses nothing;
 *  - no word list on this path: the marks decide. */
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {DisclosureLedger,TURN_DISCLOSURE_CLOSED} from '../core/harness/disclosure';
import {HARNESS_SPEC} from '../core/harness/spec';
import type {SemanticField} from '../core/semantic-model/types';
import {HeldValue,applyOutputClasses,revealHeld,toolByName,type ToolOutput} from '../core/tool-contract';
import {discloseFixedReply,readReplyDisclosure,replyDiscloser,type FixedToolReply} from '../core/tool-catalogue';
import {openDisclosure,strictDisclosure} from './helpers/turn-disclosure';

const TEXT=new RegExp('^'+HARNESS_SPEC.disclosure.textPlaceholder.replace(/[{}]/g,'\\$&').replace('#','\\d+')+'$');
const FIGURE=new RegExp('^'+HARNESS_SPEC.disclosure.placeholder.replace(/[{}]/g,'\\$&').replace('#','\\d+')+' \\((below|between|at least) ');
const output=(name:string):ToolOutput=>{const found=toolByName(name);if(!found)throw Error('no contract '+name);return found.output;};
const replyOf=(name:string,tool:'read'|'preview',raw:unknown,declared=output(name)):FixedToolReply=>
 Object.freeze({ok:true as const,tool,name,output:applyOutputClasses(declared,raw)});
const balances=()=>replyOf('leave.balance','read',[
 {leaveTypeId:'11111111-1111-4111-8111-111111111111',leaveType:'Fictional Open Leave',annualLeave:true,canApplyFor:12,pending:0},
 {leaveTypeId:'22222222-2222-4222-8222-222222222222',leaveType:'Fictional Wellbeing Leave',annualLeave:false,canApplyFor:3.5,pending:1},
 {leaveTypeId:'33333333-3333-4333-8333-333333333333',leaveType:'FICTIONAL  wellbeing LEAVE',annualLeave:false,canApplyFor:1,pending:0},
 {leaveTypeId:'44444444-4444-4444-8444-444444444444',leaveType:'Fictional Never Marked Leave',annualLeave:false,canApplyFor:0,pending:0},
]);
type Row=Readonly<Record<string,unknown>>;
const disclosed=(reply:FixedToolReply,policy:unknown,ledger=new DisclosureLedger('agent-run:test'))=>{
 const done=discloseFixedReply(reply,output((reply as {name:string}).name),ledger,policy);
 if(!done.reply.ok)throw Error('refused');
 return {rows:done.reply.output as readonly Row[],applied:done.applied,ledger,text:JSON.stringify(done.reply)};
};

describe('type names',()=>{
 it('sends a released name, and one placeholder per withheld name for the whole unit',()=>{
  const {rows,applied,ledger,text}=disclosed(balances(),openDisclosure('Fictional Open Leave'));
  expect(rows).toHaveLength(4);
  expect(rows[0].leaveType).toBe('Fictional Open Leave');
  expect(rows[1].leaveType).toMatch(TEXT);
  // The same name in other letter case and spacing is the same placeholder; an unknown name is held too.
  expect(rows[2].leaveType).toBe(rows[1].leaveType);
  expect(rows[3].leaveType).toMatch(TEXT);expect(rows[3].leaveType).not.toBe(rows[1].leaveType);
  expect(text).not.toMatch(/wellbeing|never marked/i);
  expect(ledger.texts.get(rows[1].leaveType as string)?.value).toBe('Fictional Wellbeing Leave');
  // Record ids are `never`: the type's id is held (its field carries a handle marker), and with no handle issuer it
  // stays held, a marker with no value (slice S7). The boolean is open.
  expect(rows.every(row=>row.leaveTypeId instanceof HeldValue&&(row.leaveTypeId as HeldValue).reason==='record_id')).toBe(true);
  expect(text).not.toMatch(/11111111|22222222|33333333|44444444/);
  expect(text.match(/\{"held":"record_id"\}/g)).toHaveLength(4);
  expect(rows.map(row=>row.annualLeave)).toEqual([true,false,false,false]);
  expect(applied).toMatchObject({strict:false,failed:false});
  expect(applied.withheld).toEqual(['[1].leaveType','[2].leaveType','[3].leaveType']);
 });
 it('a strict policy sends no type name, the released ones included',()=>{
  const {rows,text}=disclosed(balances(),strictDisclosure('Fictional Open Leave','Fictional Wellbeing Leave'));
  expect(rows.map(row=>row.leaveType).every(value=>TEXT.test(String(value)))).toBe(true);
  expect(text).not.toMatch(/fictional/i);
 });
 it('fails closed: no policy, a malformed one, a read that throws or answers anything malformed',async()=>{
  for(const policy of [undefined,null,{},{releasedTypeNames:['fictional open leave'],strict:false,failed:false},{releasedTypeNames:new Set(['fictional open leave']),strict:'no',failed:false}]){
   const {rows,applied,text}=disclosed(balances(),policy);
   expect(rows[0].leaveType,JSON.stringify(policy)).toMatch(TEXT);
   expect(applied).toMatchObject({strict:true,failed:true});
   expect(text).not.toMatch(/fictional/i);
  }
  const ctx={tenantId:'55555555-5555-4555-8555-555555555555',roles:[],grants:[]} as SessionContext;
  expect(await readReplyDisclosure(ctx,ctx.tenantId,async()=>{throw Error('Fictional read failure.');})).toBe(TURN_DISCLOSURE_CLOSED);
  expect(await readReplyDisclosure(ctx,ctx.tenantId,async()=>({strict:false}))).toBe(TURN_DISCLOSURE_CLOSED);
  const open=openDisclosure('Fictional Open Leave');
  expect(await readReplyDisclosure(ctx,ctx.tenantId,async()=>open)).toBe(open);
 });
 it('one unit reads the policy once, at the first reply that needs it, and keeps one ledger',async()=>{
  let reads=0;
  const ctx={tenantId:'55555555-5555-4555-8555-555555555555',roles:[],grants:[]} as SessionContext;
  const unit=replyDiscloser(ctx,{companyId:ctx.tenantId,ledgerKey:'agent-run:test'},async()=>{reads++;return openDisclosure('Fictional Open Leave');});
  const refusal:FixedToolReply=Object.freeze({ok:false as const,tool:'read' as const,name:'leave.balance',refusal:Object.freeze({kind:'unknown_tool' as const})});
  expect(await unit.disclose(refusal,output('leave.balance'))).toEqual(refusal);
  expect(reads).toBe(0);
  const first=await unit.disclose(balances(),output('leave.balance')),second=await unit.disclose(balances(),output('leave.balance'));
  expect(reads).toBe(1);
  const held=(reply:typeof first)=>(reply as {output:readonly Row[]}).output[1].leaveType;
  expect(held(second)).toBe(held(first));
  // A failing read is closed for the whole unit.
  const failing=replyDiscloser(ctx,{companyId:ctx.tenantId,ledgerKey:'agent-run:test'},async()=>{throw Error('Fictional read failure.');});
  expect(((await failing.disclose(balances(),output('leave.balance'))) as {output:readonly Row[]}).output[0].leaveType).toMatch(TEXT);
 });
});

describe('figures, personal facts and names',()=>{
 it('bands figures and keeps the exact figure in the ledger only',()=>{
  const {rows,ledger,text}=disclosed(balances(),openDisclosure('Fictional Open Leave'));
  expect(rows[0].canApplyFor).toMatch(FIGURE);
  expect(ledger.figures.get(String(rows[0].canApplyFor).split(' ')[0])?.value).toBe(12);
  expect(text).not.toMatch(/3\.5/);
 });
 it('withholds a preview\'s personal facts (about another person by its class) and bands its figures',()=>{
  const reply=replyOf('leave.preview_application','preview',{days:2,balanceAvailable:10,balanceAfter:8,hasHalfScheduleDate:false,isEmergencySplit:false,
   availableBalance:9,availableAfter:7,unpaidDays:0,holidayWarnings:[{country:'MY',state:'Fictional State',year:2027,loaded:3,required:11}],dayRows:[{day:'x'}]});
  const done=discloseFixedReply(reply,output('leave.preview_application'),new DisclosureLedger('k'),openDisclosure());
  const value=(done.reply as {output:Row}).output;
  expect(value.days).toMatch(TEXT);
  expect(value.balanceAfter).toMatch(FIGURE);
  expect(value.hasHalfScheduleDate).toBe(false);
  expect(value.holidayWarnings).toEqual([{country:'MY',state:'Fictional State',year:2027,loaded:3,required:11}]);
  expect('dayRows' in value).toBe(false);
 });
 it('keeps the caller\'s own minimum facts and withholds the name of who decided, strict or not',()=>{
  const row={lineId:'66666666-6666-4666-8666-666666666666',requestId:'77777777-7777-4777-8777-777777777777',requestRef:'R-1',workedDate:'2026-11-07',dayType:'rest_day',
   hours:4,days:0.5,submittedOn:'2026-11-08',approvalStatus:'approved',decidedOn:'2026-11-09',decidedByName:'Fictional Decider Person',reason:'Fictional words'};
  for(const policy of [openDisclosure(),strictDisclosure()]){
   const done=discloseFixedReply(replyOf('leave.own_credit_history','read',[row]),output('leave.own_credit_history'),new DisclosureLedger('k'),policy);
   const [value]=(done.reply as {output:readonly Row[]}).output;
   expect(value).toMatchObject({workedDate:'2026-11-07',dayType:'rest_day',hours:4,approvalStatus:'approved'});
   expect(value.decidedByName).toMatch(TEXT);
   expect(JSON.stringify(done.reply)).not.toMatch(/Fictional Decider|Fictional words|R-1/);
  }
 });
 it('a strict policy withholds a name field of any class; an open one keeps an open name and screens identifiers from it',()=>{
  const f=(name:string,type:SemanticField['type'],disclosure:SemanticField['disclosure']):SemanticField=>({name,type,disclosure,meaning:'Fictional.'});
  const declared:ToolOutput={shape:'object',audience:'self',fields:[f('teamName','name','full'),f('note','label','full'),f('ref','id','full')]};
  const raw={teamName:'Fictional Team Lead',note:'Write to fictional.person@example.test',ref:'88888888-8888-4888-8888-888888888888'};
  const reply=replyOf('fictional.read','read',raw,declared);
  const open=(discloseFixedReply(reply,declared,new DisclosureLedger('k'),openDisclosure()).reply as {output:Row}).output;
  expect(open.teamName).toBe('Fictional Team Lead');
  expect(open.note).not.toContain('fictional.person@example.test');
  // A record id under a `full` field is not as declared: it stays held and serialises as a marker.
  expect(open.ref).toBeInstanceOf(HeldValue);expect(revealHeld(open.ref as HeldValue)).toBe(raw.ref);
  expect(JSON.stringify(open)).not.toContain(raw.ref);
  const strict=discloseFixedReply(reply,declared,new DisclosureLedger('k'),strictDisclosure());
  expect((strict.reply as {output:Row}).output.teamName).toMatch(TEXT);
  expect(JSON.stringify(strict.reply)).not.toContain('Fictional Team Lead');
 });
});

describe('what is not disclosed',()=>{
 it('passes a refusal as given, discloses nothing of another fixed tool, and nothing without a declared output',()=>{
  const ledger=new DisclosureLedger('k');
  const refusal:FixedToolReply=Object.freeze({ok:false as const,tool:'read' as const,name:'leave.balance',refusal:Object.freeze({kind:'owner_refused',code:'subject_not_authorised'}) as never});
  expect(discloseFixedReply(refusal,output('leave.balance'),ledger,openDisclosure()).reply).toEqual(refusal);
  const card:FixedToolReply=Object.freeze({ok:true as const,tool:'run' as const,name:'leave.apply',answer:'ask_me' as const,reason:'dial_ask_first',
   card:new HeldValue('record_id','99999999-9999-4999-8999-999999999999'),changed:false as const});
  expect(discloseFixedReply(card,output('leave.apply'),ledger,openDisclosure()).reply).toEqual({ok:false,tool:'run',refusal:{kind:'unknown_tool'}});
  expect(discloseFixedReply(balances(),null,ledger,openDisclosure()).reply).toEqual({ok:true,tool:'read',name:'leave.balance',output:null});
 });
 it('has no word list: the marks decide',()=>{
  const source=readFileSync('core/tool-catalogue/disclose.ts','utf8');
  expect(source.length).toBeGreaterThan(1000);
  expect(source).not.toMatch(/SENSITIVE_LABEL|ai-sensitive-names|namesAreAiSensitive|seeded(?:LeaveType|PayItem)AiSensitive/);
  // The list's own distinctive words never appear in code here.
  expect(source).not.toMatch(/quarantine|chemo|outpatient|counsell?ing/i);
  // The rules and the policy read are the harness's own, through the wiring's harness bridge (slice S7).
  expect(source).toMatch(/from '\.\.\/teras-wiring\/harness-bridge'/);
  const bridge=readFileSync('core/teras-wiring/harness-bridge.ts','utf8');
  expect(bridge).toMatch(/from '\.\.\/harness\/disclosure'/);expect(bridge).toMatch(/from '\.\.\/harness\/turn-disclosure'/);
 });
});
