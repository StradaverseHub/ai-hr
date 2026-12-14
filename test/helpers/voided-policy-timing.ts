/** Shared harness for the 8490 / 8510 access-rule timing cases (ADR 0181 rule 2): one reader-role employment policy gains
 * `voided_at IS NULL`. Each case EXPLAIN ANALYZEs the same statements under the OLD and the NEW rule text, in one
 * transaction that is rolled back: as the test superuser it restates the policy text (ALTER POLICY), then switches to the
 * reader role with the persona's session identity and JIT off, so row security applies exactly as inside that role's
 * definers. A warm-up run precedes every measured run. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {owner,type Base} from '../harness';
import type {SessionContext} from '../../db/client';

export type PlanNode={'Node Type':string;'Relation Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;
 'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Plans?:PlanNode[]};
export type Timed={count:number;executionMs:number;planningMs:number;buffers:number;employmentLoops:number;
 profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');

/** Voids `ids` the way an import revert does (ADR-0157): the row keeps its company, assignment and pay. */
export async function voidEmployments(b:Base,ids:readonly string[]){
 await owner.client`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional reverted import',
  voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null
  where tenant_id=${b.tenantId}::uuid and id=any(${`{${ids.join(',')}}`}::uuid[])`;
}

/** Runs `statement` under `rule` as `role` for `ctx`: a warm-up, then the measured EXPLAIN ANALYZE and the row count. */
export async function timeUnderRule(o:{policy:string;rule:string;role:string;ctx:SessionContext;statement:string}):Promise<Timed>{
 let out:Timed|undefined;
 await owner.client.begin(async tx=>{
  await tx.unsafe(`alter policy ${o.policy} on public.employment using (${o.rule})`);
  await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
   set_config('app.grants',$4,true),set_config('jit','off',true)`,[o.ctx.tenantId,o.ctx.userId??'',(o.ctx.roles??[]).join(','),JSON.stringify(o.ctx.grants??[])]);
  await tx.unsafe(`set local role ${o.role}`);
  const [profile]=await tx.unsafe(`select current_user::text as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Timed['profile'][];
  await tx.unsafe(`explain (analyze, buffers, format json) ${o.statement}`);
  const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${o.statement}`);
  const [result]=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
  const [{count}]=await tx.unsafe(o.statement) as unknown as {count:string}[];
  const all=nodes(result.Plan);
  out={count:Number(count),executionMs:result['Execution Time'],planningMs:result['Planning Time'],
   buffers:(result.Plan['Shared Hit Blocks']??0)+(result.Plan['Shared Read Blocks']??0),
   employmentLoops:Math.max(0,...all.filter(n=>n['Relation Name']==='employment').map(n=>n['Actual Loops']??0)),profile};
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
  console.log(`POLICY_TIMING_${o.tag} `+JSON.stringify({label:o.label,rule,count:t.count,executionMs:round(t.executionMs),planningMs:round(t.planningMs),buffers:t.buffers,employmentLoops:t.employmentLoops}));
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
