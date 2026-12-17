/** Migration numbering controls (owner decision, 16 December 2026; docs/adr/2026-12-16-migration-numbering-five-digit.md).
 * Pure: synthetic journals only, no database, git or migration execution. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {NUMBERED_IDX_OFFSET,NUMBERED_WHEN_BASE,migrationProblems,numberingProblems,reviewedMigrationProblems} from './check-migration-order.mjs';

const entry=(number,name='example_change',digits=String(number))=>({idx:number+NUMBERED_IDX_OFFSET,version:'7',when:NUMBERED_WHEN_BASE+number,tag:`${digits}_${name}`,breakpoints:true});
const base=[entry(9600,'leave_event_quota'),entry(9640,'leave_entitlement_rounding_one_setting')];
const sql=()=>Buffer.from('select 1;');
const all=(before,after)=>reviewedMigrationProblems(before,after,sql,sql).problems;

test('the current journal follows the numbering from 7200 on, so pending formula entries stay valid',()=>{
 const entries=JSON.parse(readFileSync(new URL('../../db/migrations/meta/_journal.json',import.meta.url),'utf8')).entries;
 const from=entries.findIndex(row=>row.tag.startsWith('7200_'));
 assert(from>0&&entries.length-from>=100,'nonempty numbered slice');
 assert.deepEqual(numberingProblems(entries.slice(0,from+1),entries),[]);
});

test('five-digit numbers from 10000 pass every journal check, after the pending four-digit ones',()=>{
 const after=[...base,entry(9660),entry(9680),entry(9690),entry(10000),entry(10010),entry(123450)];
 assert.deepEqual(all(base,after),[]);
 assert.equal(after.at(-3).when,1795495010000);assert.equal(after.at(-3).idx,13400);
 assert(after.every((row,i)=>i===0||(row.when>after[i-1].when&&row.idx>after[i-1].idx)),'when and idx strictly rise');
});

test('a lower number arriving after a five-digit one is refused, as drizzle would skip it',()=>{
 const landed=[...base,entry(10000)];
 assert(migrationProblems(landed,[...landed,entry(9680)],sql,sql).length>0);
 assert(all(landed,[...landed,entry(9680)]).length>0);
});

test('the retired 9700-9999 range, broken formulas and malformed tags are refused',()=>{
 const refused=[
  [entry(9700),'retired'],[entry(9930,'register_section_import_jobs'),'retired'],[entry(9990),'retired'],
  [{...entry(10000),idx:13041},'needs idx 13400'],[{...entry(10000),when:1795495009999+2},'when 1795495010000'],
  [{...entry(10000),when:Date.UTC(2026,11,16)},'when 1795495010000'],
  [entry(10000,'example','010000'),'tag must be'],[entry(10000,'Example_Change'),'tag must be'],[entry(10000,'double__underscore'),'tag must be'],
  [{...entry(10000),tag:'10000'},'tag must be'],[{...entry(10000),tag:'ai_10000'},'tag must be'],[entry(964,'three_digits','964'),'tag must be'],
 ];
 for(const [row,reason] of refused){
  const problems=numberingProblems(base,[...base,row]);
  assert.equal(problems.length,1,row.tag);assert.match(problems[0],new RegExp(reason),row.tag);
 }
});

test('only entries appended to a numbered base are checked',()=>{
 const old=[{idx:740,version:'7',when:1793330004800,tag:'5100_import_history_kind',breakpoints:true}];
 assert.deepEqual(numberingProblems(old,[...old,{idx:741,version:'7',when:1793330004801,tag:'5101_old_era_offset',breakpoints:true}]),[]);
 const odd={...entry(9640),idx:1,when:2};
 assert.deepEqual(numberingProblems([...base,odd],[...base,odd,entry(10000)]),[]);
 assert.deepEqual(numberingProblems(base,base),[]);
});
