/** Migration 8270 (boards 182c7136 + 88e26a6f) access-rule timing at group scale (ADR 0181 rule 2, FUTURE-BUILD-CONTRACT).
 *
 * 8270 adds eight owner-only policies (`TO ai_hr_owner`), never evaluated for the application role: SELECT on the three
 * forced tables the reward roster reads (reward_snapshot_comp_movement, job_architecture_position_revision,
 * job_architecture_catalogue_revision) for the held sync runner or a roster read, SELECT on reward_governance,
 * reward_uploaded_review and reward_unit_setup, and ALL on reward_governance_public and reward_pat_basis, for the held sync
 * writer or a person's own late correction. Each rule is the tenant key plus an uncorrelated `(SELECT app.…())` init
 * plan, evaluated once per statement. This case builds the 71-company / 1,000-employment scale fixture and, as the
 * application role under row security with JIT off, EXPLAIN ANALYZEs the application's reads of every one of those tables
 * it may read, for the group administrator and a single-company administrator. Each read stays within the recorded
 * ceilings; the measurements are printed as POLICY_TIMING_8270 lines. The eight policies are pinned owner-only, so the
 * application's read cost on those tables is unchanged by 8270. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

/** Ceilings (rule 15), the same as the 8120 timing case of the Rewards tables. */
const LIMITS={executionMs:1500,planningMs:200};
const CASE_TIMEOUT=300_000;
const TABLES=['reward_snapshot_comp_movement','job_architecture_position_revision','job_architecture_catalogue_revision','reward_governance',
 'reward_uploaded_review','reward_unit_setup','reward_governance_public','reward_pat_basis'] as const;
const POLICIES=[['reward_data_sync_architecture_catalogue','r'],['reward_data_sync_architecture_position','r'],['reward_data_sync_governance_read','r'],
 ['reward_data_sync_pat_basis_write','*'],['reward_data_sync_pay_change','r'],['reward_data_sync_public_write','*'],['reward_data_sync_setup_read','r'],
 ['reward_data_sync_upload_read','r']] as const;
let b:Base,fixture:ScaleFixture;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 await owner.db.execute(sql.raw(`analyze ${TABLES.map(t=>`public.${t}`).join(', ')}`));
},600_000);
afterAll(closeAll);

type Plan={'Node Type':string;'Relation Name'?:string;'Actual Loops'?:number;Plans?:Plan[]};
async function explain(ctx:SessionContext,statement:string){
 return withTenant(ctx,async tx=>{
  const[profile]=await tx.execute<{role:string;bypass:boolean;rowSecurity:string;jit:string}>(sql`select current_user::text as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`);
  const rows=await tx.execute<Record<string,unknown>>(sql.raw(`explain (analyze, buffers, format json) ${statement}`));
  const[result]=rows[0]['QUERY PLAN'] as [{Plan:Plan;'Execution Time':number;'Planning Time':number}];
  return{profile,plan:result.Plan,executionMs:result['Execution Time'],planningMs:result['Planning Time']};
 });
}
const nodes=(n:Plan):Plan[]=>[n,...(n.Plans??[]).flatMap(nodes)];

describe('8270 reward data sync access rules at group scale (71 companies, 1,000 employments)',()=>{
 it('keeps the application reads of the tables 8270 adds owner-only rules to bounded, and the rules owner-only',async()=>{
  expect(fixture.companyIds).toHaveLength(71);
  const readable=(await owner.db.execute<{name:string}>(sql`select t as name from unnest(${`{${TABLES.join(',')}}`}::text[]) t
   where has_table_privilege('ai_hr_app','public.'||t,'select') order by t`)).map(r=>r.name);
  // The application reads the job architecture and Rewards governance tables; at least those are measured.
  expect(readable.length).toBeGreaterThanOrEqual(3);
  for(const [persona,ctx] of [['group',fixture.personas.group],['single company',fixture.personas.single]] as const){
   for(const table of readable){
    await measureAgainWhenSlow(`${persona} | ${table}`,async within=>{
     const explained=await explain(ctx,`select count(*) from ${table}`);
     expect(explained.profile,`${persona} | ${table}`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
     const loops=Math.max(0,...nodes(explained.plan).map(n=>n['Actual Loops']??0));
     console.log('POLICY_TIMING_8270 '+JSON.stringify({persona,table,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,maxLoops:loops}));
     within(`${persona} | ${table}: execution ms`,explained.executionMs,LIMITS.executionMs);
     within(`${persona} | ${table}: planning ms`,explained.planningMs,LIMITS.planningMs);
    });
   }
  }
  // The new rule text is owner-only: the application role never evaluates it.
  const policies=await owner.db.execute<{name:string;roles:string[];cmd:string}>(sql`select polname::text as name,array(select rolname::text from pg_roles where oid=any(polroles)) as roles,
   polcmd::text as cmd from pg_policy where polname like 'reward_data_sync_%' order by polname`);
  expect(policies.map(p=>[p.name,p.roles,p.cmd])).toEqual(POLICIES.map(([name,cmd])=>[name,['ai_hr_owner'],cmd]));
 },CASE_TIMEOUT);
});
