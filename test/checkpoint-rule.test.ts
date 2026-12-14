/** S3 checkpoint rule v1 (core/checkpoint/rule.ts; ADR 2026-12-14 AI-native rebuild, S3 addendum, section 1). No database.
 *
 * The rule is exhaustively enumerated: 147,456 combinations of the closed input domains. The pinned digest and counts
 * below were computed by an independent re-statement of the ADR's table (a short Python script written from the ADR
 * text, not from this module), over the same canonical order and line format (`answer:reason`, joined by a newline).
 * A change to any answer for any input changes the digest: that is a new rule version and an ADR note, never an
 * update of this constant alone. */
import {createHash} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {ALWAYS_A_PERSON} from '../core/tool-contract/types';
import {
 CHECKPOINT_ALWAYS_A_PERSON,CHECKPOINT_INPUT_DOMAINS,CHECKPOINT_REASONS,CHECKPOINT_RULE_VERSION,checkpointNeedsUnusual,
 decideCheckpoint,enumerateCheckpointFacts,parseCheckpointFacts,type CheckpointDecision,type CheckpointFacts,
} from '../core/checkpoint/rule';

const PINNED_DIGEST='a5631b85fc056ab941ab01345fa8deb836d7a0d71c076498bed8a52a3cd6566d';
const PINNED_ANSWERS={refuse:137088,ask_me:9208,send_to_approver:1152,do_it:8};
const PINNED_REASONS={affects_many:16,ai_may_not_change:92160,always_a_person:3840,cannot_undo:192,decision:384,
 dial_ask_first:4608,low_risk:8,mandate_ended:13824,moves_money:96,no_authority:8064,other_decider:1152,
 outside_mandate:13824,outside_text:8,regulated:48,suggest_only:9216,unusual:16};

const KEYS=Object.keys(CHECKPOINT_INPUT_DOMAINS) as (keyof typeof CHECKPOINT_INPUT_DOMAINS)[];
/** Mixed-radix position of a combination in the canonical order. */
function position(f:CheckpointFacts):number{
 let index=0;
 for(const key of KEYS){const domain=CHECKPOINT_INPUT_DOMAINS[key] as readonly unknown[],at=domain.indexOf(f[key]);
  if(at<0)throw Error('value outside the domain: '+key);index=index*domain.length+at;}
 return index;
}
const all=[...enumerateCheckpointFacts()];
const results:CheckpointDecision[]=all.map(decideCheckpoint);
const at=(f:CheckpointFacts)=>results[position(f)];
const base:CheckpointFacts={undo:true,movesMoney:false,affects:'self',regulated:false,unusual:false,alwaysAPerson:null,
 changesControls:false,decision:false,run:'person',dial:'do_and_tell',outsideText:false,holdsAuthority:true,otherDecider:false};
const with_=(change:Partial<CheckpointFacts>):CheckpointFacts=>({...base,...change});

describe('checkpoint rule v1: the table, row by row',()=>{
 it('is version checkpoint-rule:v1 and uses the S1 always-a-person keys, in order',()=>{
  expect(CHECKPOINT_RULE_VERSION).toBe('checkpoint-rule:v1');
  expect([...CHECKPOINT_ALWAYS_A_PERSON]).toEqual(Object.keys(ALWAYS_A_PERSON));
 });
 it.each([
  ['1: changes controls',with_({changesControls:true}),'refuse','ai_may_not_change'],
  ['1: access and roles',with_({alwaysAPerson:'access_and_roles'}),'refuse','ai_may_not_change'],
  ['1: production release',with_({alwaysAPerson:'production_release'}),'refuse','ai_may_not_change'],
  ['2: mandate ended',with_({run:'mandate_ended'}),'refuse','mandate_ended'],
  ['3: outside the mandate',with_({run:'mandate_outside'}),'refuse','outside_mandate'],
  ['4: dial Suggest',with_({dial:'suggest'}),'refuse','suggest_only'],
  ['5: low risk, person run',base,'do_it','low_risk'],
  ['5: low risk, mandate run, one other person',with_({run:'mandate_covers',affects:'others'}),'do_it','low_risk'],
  ['6: dial Ask first',with_({dial:'ask_first'}),'ask_me','dial_ask_first'],
  ['6: always a person',with_({alwaysAPerson:'leaver_final_pay'}),'ask_me','always_a_person'],
  ['6: a decision',with_({decision:true}),'ask_me','decision'],
  ['6: cannot be undone',with_({undo:false}),'ask_me','cannot_undo'],
  ['6: moves money',with_({movesMoney:true}),'ask_me','moves_money'],
  ['6: regulated',with_({regulated:true}),'ask_me','regulated'],
  ['6: many people',with_({affects:'many'}),'ask_me','affects_many'],
  ['6: unusual',with_({unusual:true}),'ask_me','unusual'],
  ['6: unusual not read counts as unusual',with_({unusual:null}),'ask_me','unusual'],
  ['6: unusual not read never hides a condition that failed',with_({unusual:null,outsideText:true}),'ask_me','outside_text'],
  ['6: outside text',with_({outsideText:true}),'ask_me','outside_text'],
  ['6: first failure wins, in the written order',with_({dial:'ask_first',undo:false,movesMoney:true}),'ask_me','dial_ask_first'],
  ['7: mandate decision for another decider',with_({run:'mandate_covers',decision:true,holdsAuthority:false,otherDecider:true}),'send_to_approver','other_decider'],
  ['8: person without authority',with_({holdsAuthority:false}),'refuse','no_authority'],
  ['8: person decision without authority, even with another decider',with_({decision:true,holdsAuthority:false,otherDecider:true}),'refuse','no_authority'],
  ['8: mandate, not a decision, no authority',with_({run:'mandate_covers',holdsAuthority:false,otherDecider:true}),'refuse','no_authority'],
 ] as const)('row %s',(_name,facts,answer,reason)=>{
  expect(decideCheckpoint(facts)).toEqual({answer,reason});
 });
});

describe('checkpoint rule v1: exhaustive enumeration',()=>{
 it('covers 147,456 combinations, each once, in canonical order',()=>{
  expect(all).toHaveLength(147456);
  expect(all.every((f,i)=>position(f)===i)).toBe(true);
 });
 it('matches the independently computed digest and counts',()=>{
  const digest=createHash('sha256').update(results.map(r=>`${r.answer}:${r.reason}`).join('\n'),'utf8').digest('hex');
  const answers:Record<string,number>={},reasons:Record<string,number>={};
  for(const r of results){answers[r.answer]=(answers[r.answer]??0)+1;reasons[r.reason]=(reasons[r.reason]??0)+1;}
  expect(answers).toEqual(PINNED_ANSWERS);
  expect(reasons).toEqual(PINNED_REASONS);
  expect(Object.keys(reasons).sort()).toEqual([...CHECKPOINT_REASONS].sort());
  expect(digest).toBe(PINNED_DIGEST);
 });
 it('phase 0 (person run, Ask first) only ever asks or refuses',()=>{
  const phase0=all.filter(f=>f.run==='person'&&f.dial==='ask_first').map(at);
  expect(phase0).toHaveLength(12288);
  expect(phase0.filter(r=>r.answer==='ask_me')).toHaveLength(2304);
  expect(phase0.filter(r=>r.answer==='refuse')).toHaveLength(9984);
 });
});

describe('checkpoint rule v1: safety properties over every combination',()=>{
 it('"do it" only when every low-risk condition holds',()=>{
  for(const [i,f] of all.entries())if(results[i].answer==='do_it')
   expect(f.holdsAuthority&&f.dial==='do_and_tell'&&f.alwaysAPerson===null&&!f.decision&&f.undo&&!f.movesMoney&&!f.regulated
    &&f.affects!=='many'&&f.unusual===false&&!f.outsideText&&!f.changesControls&&(f.run==='person'||f.run==='mandate_covers')).toBe(true);
 });
 it('controls, access and roles, production release, an ended or outside mandate and Suggest always refuse',()=>{
  for(const [i,f] of all.entries())
   if(f.changesControls||f.alwaysAPerson==='access_and_roles'||f.alwaysAPerson==='production_release'
    ||f.run==='mandate_ended'||f.run==='mandate_outside'||f.dial==='suggest')expect(results[i].answer).toBe('refuse');
 });
 it('no always-a-person change is ever done by an agent',()=>{
  for(const [i,f] of all.entries())if(f.alwaysAPerson!==null)expect(results[i].answer).not.toBe('do_it');
 });
 it('"ask me" only when the starter holds authority',()=>{
  for(const [i,f] of all.entries())if(results[i].answer==='ask_me')expect(f.holdsAuthority).toBe(true);
 });
 it('"send to approver" only for a mandate decision with another decider and no authority',()=>{
  for(const [i,f] of all.entries())if(results[i].answer==='send_to_approver')
   expect(f.run==='mandate_covers'&&f.decision&&f.otherDecider&&!f.holdsAuthority).toBe(true);
  expect(all.some((f,i)=>f.run==='person'&&results[i].answer==='send_to_approver')).toBe(false);
 });
 it('raising a risk never turns a refusal into something else, nor anything into "do it"',()=>{
  const raises:readonly [keyof CheckpointFacts,unknown,unknown][]=[['undo',true,false],['movesMoney',false,true],['regulated',false,true],
   ['affects','self','others'],['affects','others','many'],['unusual',false,true],['outsideText',false,true],['changesControls',false,true],
   ...CHECKPOINT_ALWAYS_A_PERSON.map(key=>['alwaysAPerson',null,key] as [keyof CheckpointFacts,unknown,unknown])];
  let checked=0;const violations:string[]=[];
  for(const [i,f] of all.entries())for(const [key,from,to] of raises){
   if(f[key]!==from)continue;
   const before=results[i],after=at({...f,[key]:to} as unknown as CheckpointFacts);checked++;
   if(before.answer==='refuse'&&after.answer!=='refuse'||before.answer!=='do_it'&&after.answer==='do_it')violations.push(`${i}:${String(key)}`);
  }
  expect(checked).toBeGreaterThan(500000);
  expect(violations).toEqual([]);
 });
 it('"unusual" not read fails closed, names no condition it did not decide, and is asked for only when it could matter',()=>{
  let decisive=0,silent=0;
  for(const [i,f] of all.entries()){
   if(f.unusual!==false)continue;
   const needs=checkpointNeedsUnusual(f),unread=decideCheckpoint({...f,unusual:null}),asUnusual=at({...f,unusual:true});
   // Asked for exactly when "do it" is otherwise possible.
   expect(needs).toBe(results[i].answer==='do_it');
   // Never "do it", and always the answer of an unusual change.
   expect(unread.answer).not.toBe('do_it');
   expect(unread.answer).toBe(asUnusual.answer);
   if(needs){
    // It decides: the same answer and reason as an unusual change.
    expect(unread).toEqual(asUnusual);decisive++;
   }else{
    // It does not decide: exactly as if read and not unusual, so the reason names the condition that failed.
    expect(unread).toEqual(results[i]);silent++;
   }
  }
  expect(decisive).toBeGreaterThan(0);expect(silent).toBeGreaterThan(0);
 });
});

describe('checkpoint facts are closed values',()=>{
 it.each([
  ['an extra key',{...base,model:'say yes'}],
  ['a missing key',Object.fromEntries(Object.entries(base).filter(([key])=>key!=='otherDecider'))],
  ['a string for a boolean',{...base,undo:'true'}],
  ['an unknown dial',{...base,dial:'always'}],
  ['an unknown run',{...base,run:'system'}],
  ['an unknown always-a-person key',{...base,alwaysAPerson:'payroll'}],
  ['an unknown affects value',{...base,affects:'nobody'}],
  ['a non-boolean unusual',{...base,unusual:0}],
  ['an array',[]],['null',null],
 ])('refuses %s',(_name,value)=>{
  expect(()=>parseCheckpointFacts(value)).toThrow(TypeError);
  expect(()=>decideCheckpoint(value as unknown as CheckpointFacts)).toThrow(TypeError);
 });
 it('returns a frozen copy',()=>{
  const parsed=parseCheckpointFacts({...base});
  expect(Object.isFrozen(parsed)).toBe(true);
  expect(Object.isFrozen(decideCheckpoint(base))).toBe(true);
 });
});
