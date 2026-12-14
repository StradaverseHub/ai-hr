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
 *  - reads pg_stat_get_xact_blocks_fetched for every relation around each measured EXPLAIN ANALYZE. An attempt during
 *    which the backend refilled a cache from pg_catalog (blocks beyond pg_class, which the probe reads itself) is retaken
 *    in the same transaction, at most five times. It is never retaken because of its buffer count. An attempt that fetches
 *    the same catalog blocks as the one before is the statement's own steady work and is kept.
 * Every attempt (buffers, catalog blocks, plan nodes) is printed with the evidence line, and the checks use the kept one. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {owner,type Base} from '../harness';
import type {SessionContext} from '../../db/client';

export type PlanNode={'Node Type':string;'Relation Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;
 'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
export type Attempt={buffers:number;executionMs:number;catalog:Record<string,number>;relations:Record<string,number>;plan:string};
export type Timed={count:number;executionMs:number;planningMs:number;buffers:number;employmentLoops:number;plan:string;
 profile:{role:string;bypass:boolean;rowSecurity:string;jit:string};attempts:Attempt[]};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');
/** The plan's shape: node types (and relations) in depth-first order. */
const planShape=(n:PlanNode)=>nodes(n).map(x=>x['Node Type']+(x['Relation Name']?`(${x['Relation Name']})`:'')).join('>');
/** The tables the measured statements and the reader rules' scope functions read. */
const MEASURED_TABLES=['employment','person','compensation','company','app_user','reward_setup_grant'].map(t=>`public.${t}`).join(',');
const MAX_ATTEMPTS=5;
/** Blocks this transaction has fetched so far from each relation (pg_stat_get_xact_blocks_fetched), catalog or not. */
const XACT_BLOCKS=`select c.oid::regclass::text as rel,c.relnamespace='pg_catalog'::regnamespace as catalog,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks
 from pg_class c where pg_stat_get_xact_blocks_fetched(c.oid)>0`;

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
  let kept:Awaited<ReturnType<typeof explain>>|undefined;
  for(let attempt=1;attempt<=MAX_ATTEMPTS&&!kept;attempt++){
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
   attempts.push({buffers:(result.Plan['Shared Hit Blocks']??0)+(result.Plan['Shared Read Blocks']??0),executionMs:result['Execution Time'],
    catalog,relations:Object.fromEntries(delta.sort((x,y)=>y.blocks-x.blocks).slice(0,8).map(r=>[r.rel,r.blocks])),plan:planShape(result.Plan)});
   const previous=attempts.at(-2);
   if(Object.keys(catalog).length===0||(previous!==undefined&&JSON.stringify(previous.catalog)===JSON.stringify(catalog)))kept=result;
  }
  if(!kept)throw new Error(`the caches were refilled during every one of ${MAX_ATTEMPTS} measurements: ${JSON.stringify(attempts.map(a=>({buffers:a.buffers,catalog:a.catalog})))}`);
  const [{count}]=await tx.unsafe(o.statement) as unknown as {count:string}[];
  const all=nodes(kept.Plan);
  out={count:Number(count),executionMs:kept['Execution Time'],planningMs:kept['Planning Time'],
   buffers:(kept.Plan['Shared Hit Blocks']??0)+(kept.Plan['Shared Read Blocks']??0),
   employmentLoops:Math.max(0,...all.filter(n=>n['Relation Name']==='employment').map(n=>n['Actual Loops']??0)),plan:planShape(kept.Plan),profile,attempts};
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
 const before=await timeUnderRule({policy:o.policy,rule:o.oldRule,role:o.role,ctx:o.ctx,statement:o.statement});
 const after=await timeUnderRule({policy:o.policy,rule:o.newRule,role:o.role,ctx:o.ctx,statement:o.statement});
 const round=(n:number)=>Math.round(n*100)/100;
 for(const [rule,t] of [['old',before],['new',after]] as const)
  console.log(`POLICY_TIMING_${o.tag} `+JSON.stringify({label:o.label,rule,count:t.count,executionMs:round(t.executionMs),planningMs:round(t.planningMs),buffers:t.buffers,employmentLoops:t.employmentLoops,
   plan:t.plan,attempts:t.attempts.map(a=>({buffers:a.buffers,ms:round(a.executionMs),catalog:a.catalog,relations:a.relations,...(a.plan===t.plan?{}:{plan:a.plan})}))}));
 for(const t of [before,after]){
  expect(t.profile,`${o.label}: runs as ${o.role} under row security`).toEqual({role:o.role,bypass:false,rowSecurity:'on',jit:'off'});
  if(!o.joinedRulesRecheck)expect(t.employmentLoops,`${o.label}: employment is scanned once`).toBeLessThanOrEqual(1);
  expect(t.executionMs,`${o.label}: execution ms`).toBeLessThanOrEqual(o.limits.executionMs);
  expect(t.planningMs,`${o.label}: planning ms`).toBeLessThanOrEqual(o.limits.planningMs);
  expect(t.buffers,`${o.label}: shared buffers`).toBeLessThanOrEqual(o.limits.buffers);
 }
 expect(o.expectedNew,`${o.label}: non-vacuous`).toBeGreaterThan(0);
 expect(o.expectedOld,`${o.label}: the fixture's voided rows are in scope`).toBeGreaterThan(o.expectedNew);
 expect(before.count,`${o.label}: the old text shows voided rows`).toBe(o.expectedOld);
 expect(after.count,`${o.label}: the new text hides exactly the voided rows`).toBe(o.expectedNew);
 expect(after.executionMs,`${o.label}: the new text costs no more than the old`).toBeLessThanOrEqual(before.executionMs*1.5+25);
 expect(after.employmentLoops,`${o.label}: the new text adds no employment loops`).toBeLessThanOrEqual(before.employmentLoops);
 expect(after.buffers,`${o.label}: the new text reads no more buffers`).toBeLessThanOrEqual(before.buffers);
}
