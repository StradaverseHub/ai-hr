/** Shared harness for the 8490 / 8510 access-rule timing cases (ADR 0181 rule 2): one reader-role employment policy gains
 * `voided_at IS NULL`. Each case EXPLAIN ANALYZEs the same statements under the OLD and the NEW rule text, in one
 * transaction that is rolled back: as the test superuser it restates the policy text (ALTER POLICY), then switches to the
 * reader role with the persona's session identity and JIT off, so row security applies exactly as inside that role's
 * definers. Fictional data only.
 *
 * Measurement hygiene (PR 408, as the 7450 and 8040 timing tests). Gate 49253115091 measured the 8490 employment read's
 * new text at 35,217 buffers against the old text's 33,203; gate 49247198633, on the same commit, measured 29,903 against
 * 33,203. A single EXPLAIN after one warm-up counts whatever the backend re-reads from pg_catalog when a relation or
 * catalog cache is invalidated (an autovacuum or analyse, the 23 other files of a gate DB unit, or the ALTER POLICY this
 * transaction itself makes). So each measurement now:
 *  - VACUUMs and analyses the tables the statements and the scope functions read, so no count includes row versions left
 *    by this file or a neighbour and both texts are planned from the same statistics;
 *  - in the transaction, runs a plain EXPLAIN (absorbs pending invalidations, takes the planner's locks) and two
 *    EXPLAIN ANALYZE warm-ups;
 *  - reads pg_stat_get_xact_blocks_fetched for every relation around each measured EXPLAIN ANALYZE, and counts the
 *    statement's own reads: the blocks it fetched from tables and indexes outside pg_catalog. That is the measured cost.
 *    The plan's shared buffers also count pg_catalog blocks, and diagnostic runs 49265760077 / 49265764798 / 49265771587
 *    (this unit's 24 files together) showed catalog refills of 0 to 20,249 blocks inside one measurement while the own
 *    reads stayed at 32,205 (old) and 27,199 (new) for the employment read and 126,495 to 126,544 / 114,470 for the join;
 *  - retakes, in the same transaction and at most five times, an attempt during which the backend refilled a cache from
 *    pg_catalog (blocks beyond pg_class, which the probe reads itself), because a rebuilt relation cache also re-reads a
 *    few index blocks (16 to 46 observed). An attempt that fetches exactly the same catalog blocks as an earlier one is the
 *    statement's steady work and is kept, also when other work of the gate disturbed an attempt between them (gate 53241013897:
 *    the second and the fifth were alike). If all five were disturbed, the least disturbed one (fewest catalog blocks) is
 *    kept and flagged. No attempt is ever chosen or retaken because of its own read count.
 * Every attempt (plan buffers, own reads, catalog blocks, plan shape) is printed with the evidence line, and the checks use
 * the kept attempt's own reads. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {owner,type Base} from '../harness';
import type {SessionContext} from '../../db/client';
import {measureAgainWhenSlow} from './timing-retake';

export type PlanNode={'Node Type':string;'Relation Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;
 'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
export type Attempt={planBuffers:number;own:number;executionMs:number;catalog:Record<string,number>;relations:Record<string,number>;plan:string;kept?:boolean};
/** `buffers` is the kept attempt's own reads (see above); `planBuffers` its plan's shared buffers, catalog included. */
export type Timed={count:number;executionMs:number;planningMs:number;buffers:number;planBuffers:number;employmentLoops:number;plan:string;
 disturbed:boolean;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string};attempts:Attempt[]};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');
/** The plan's shape: node types (and relations) in depth-first order. */
const planShape=(n:PlanNode)=>nodes(n).map(x=>x['Node Type']+(x['Relation Name']?`(${x['Relation Name']})`:'')).join('>');
/** The tables the measured statements and the reader rules' scope functions read. */
const MEASURED_TABLES=['employment','person','compensation','company','app_user','reward_setup_grant'].map(t=>`public.${t}`).join(',');
const MAX_ATTEMPTS=5;
/** Blocks this transaction has fetched so far from each relation (pg_stat_get_xact_blocks_fetched), catalog or not. */
const XACT_BLOCKS=`select c.oid::regclass::text as rel,c.relnamespace in ('pg_catalog'::regnamespace,'pg_toast'::regnamespace,'information_schema'::regnamespace) as catalog,
 pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0`;

/** Voids `ids` the way an import revert does (ADR-0157): the row keeps its company, assignment and pay. */
export async function voidEmployments(b:Base,ids:readonly string[]){
 await owner.client`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional reverted import',
  voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null
  where tenant_id=${b.tenantId}::uuid and id=any(${`{${ids.join(',')}}`}::uuid[])`;
}

/** Runs `statement` under `rule` as `role` for `ctx` with the hygiene above, and returns the kept attempt and every
 * attempt. `disturb` is the negative control: it restates the policy just before the first measured attempt, so that
 * attempt must rebuild employment's relation cache from pg_catalog and be retaken. */
export async function timeUnderRule(o:{policy:string;rule:string;role:string;ctx:SessionContext;statement:string;disturb?:boolean}):Promise<Timed>{
 let out:Timed|undefined;
 await owner.client.unsafe(`vacuum (analyze) ${MEASURED_TABLES}`);
 await owner.client.begin(async tx=>{
  await tx.unsafe(`set local statement_timeout = '120s'`);
  await tx.unsafe(`alter policy ${o.policy} on public.employment using (${o.rule})`);
  await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
   set_config('app.grants',$4,true),set_config('jit','off',true)`,[o.ctx.tenantId,o.ctx.userId??'',(o.ctx.roles??[]).join(','),JSON.stringify(o.ctx.grants??[])]);
  await tx.unsafe(`set local role ${o.role}`);
  const [profile]=await tx.unsafe(`select current_user::text as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Timed['profile'][];
  const explain=async()=>{
   const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${o.statement}`);
   return ((rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}])[0];
  };
  await tx.unsafe(`explain (format json) ${o.statement}`);
  for(let warm=0;warm<2;warm++)await explain();
  const attempts:Attempt[]=[];
  const results:Awaited<ReturnType<typeof explain>>[]=[];
  let keep=-1;
  for(let attempt=1;attempt<=MAX_ATTEMPTS&&keep<0;attempt++){
   if(o.disturb&&attempt===1){
    await tx.unsafe('reset role');
    await tx.unsafe(`alter policy ${o.policy} on public.employment using (${o.rule})`);
    await tx.unsafe(`set local role ${o.role}`);
   }
   const before=new Map((await tx.unsafe(XACT_BLOCKS) as unknown as {rel:string;blocks:number}[]).map(r=>[r.rel,r.blocks]));
   const result=await explain();
   const after=await tx.unsafe(XACT_BLOCKS) as unknown as {rel:string;catalog:boolean;blocks:number}[];
   const delta=after.map(r=>({...r,blocks:r.blocks-(before.get(r.rel)??0)})).filter(r=>r.blocks>0);
   const catalog=Object.fromEntries(delta.filter(r=>r.catalog&&r.rel!=='pg_class'&&!r.rel.startsWith('pg_class_')).map(r=>[r.rel,r.blocks]));
   results.push(result);
   attempts.push({planBuffers:(result.Plan['Shared Hit Blocks']??0)+(result.Plan['Shared Read Blocks']??0),
    own:delta.filter(r=>!r.catalog).reduce((n,r)=>n+r.blocks,0),executionMs:result['Execution Time'],
    catalog,relations:Object.fromEntries(delta.filter(r=>!r.catalog).sort((x,y)=>y.blocks-x.blocks).slice(0,8).map(r=>[r.rel,r.blocks])),plan:planShape(result.Plan)});
   if(Object.keys(catalog).length===0||attempts.slice(0,-1).some(earlier=>JSON.stringify(earlier.catalog)===JSON.stringify(catalog)))keep=attempts.length-1;
  }
  const disturbed=keep<0;
  const catalogBlocks=(a:Attempt)=>Object.values(a.catalog).reduce((n,v)=>n+v,0);
  if(disturbed)keep=attempts.reduce((best,a,i)=>catalogBlocks(a)<catalogBlocks(attempts[best])?i:best,0);
  const kept=results[keep];
  const [{count}]=await tx.unsafe(o.statement) as unknown as {count:string}[];
  const all=nodes(kept.Plan);
  out={count:Number(count),executionMs:kept['Execution Time'],planningMs:kept['Planning Time'],buffers:attempts[keep].own,
   planBuffers:attempts[keep].planBuffers,employmentLoops:Math.max(0,...all.filter(n=>n['Relation Name']==='employment').map(n=>n['Actual Loops']??0)),
   plan:planShape(kept.Plan),disturbed,profile,attempts:attempts.map((a,i)=>i===keep?{...a,kept:true}:a)};
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}

/** Compares the old and new rule text on one statement: the profile, the exact visible populations, one employment scan,
 * the new text costing no more than the old one (plus measurement noise) and absolute ceilings. */
export async function compareRules(o:{tag:string;label:string;policy:string;role:string;ctx:SessionContext;statement:string;
 oldRule:string;newRule:string;expectedOld:number;expectedNew:number;limits:{executionMs:number;planningMs:number;buffers:number};
 /** Set when other, unchanged rules on the joined tables re-check employment per row (2205's person / compensation
  * rules): then the new text may add no employment loops or buffers to the old text's, instead of one scan. */
 joinedRulesRecheck?:boolean}){
 await measureAgainWhenSlow(o.label,async within=>{
  const before=await timeUnderRule({policy:o.policy,rule:o.oldRule,role:o.role,ctx:o.ctx,statement:o.statement});
  const after=await timeUnderRule({policy:o.policy,rule:o.newRule,role:o.role,ctx:o.ctx,statement:o.statement});
  const round=(n:number)=>Math.round(n*100)/100;
  for(const [rule,t] of [['old',before],['new',after]] as const)
   console.log(`POLICY_TIMING_${o.tag} `+JSON.stringify({label:o.label,rule,count:t.count,executionMs:round(t.executionMs),planningMs:round(t.planningMs),buffers:t.buffers,employmentLoops:t.employmentLoops,
    planBuffers:t.planBuffers,disturbed:t.disturbed,plan:t.plan,attempts:t.attempts.map(a=>({own:a.own,planBuffers:a.planBuffers,ms:round(a.executionMs),
     catalog:a.catalog,...(a.kept?{kept:true}:{}),...(a.plan===t.plan?{}:{plan:a.plan})})),relations:t.attempts.find(a=>a.kept)?.relations}));
  for(const t of [before,after]){
   expect(t.profile,`${o.label}: runs as ${o.role} under row security`).toEqual({role:o.role,bypass:false,rowSecurity:'on',jit:'off'});
   if(!o.joinedRulesRecheck)expect(t.employmentLoops,`${o.label}: employment is scanned once`).toBeLessThanOrEqual(1);
   within(`${o.label}: execution ms`,t.executionMs,o.limits.executionMs);
   within(`${o.label}: planning ms`,t.planningMs,o.limits.planningMs);
   expect(t.buffers,`${o.label}: shared buffers`).toBeLessThanOrEqual(o.limits.buffers);
  }
  expect(o.expectedNew,`${o.label}: non-vacuous`).toBeGreaterThan(0);
  expect(o.expectedOld,`${o.label}: the fixture's voided rows are in scope`).toBeGreaterThan(o.expectedNew);
  expect(before.count,`${o.label}: the old text shows voided rows`).toBe(o.expectedOld);
  expect(after.count,`${o.label}: the new text hides exactly the voided rows`).toBe(o.expectedNew);
  within(`${o.label}: the new text costs no more than the old`,after.executionMs,before.executionMs*1.5+25);
  expect(after.employmentLoops,`${o.label}: the new text adds no employment loops`).toBeLessThanOrEqual(before.employmentLoops);
  expect(after.buffers,`${o.label}: the new text reads no more buffers`).toBeLessThanOrEqual(before.buffers);
 });
}
