/** Migration 10390 (board 0bf0b3f9; owner, 22 December 2026: "Narrow them (b)"): domain_event_read no longer lets a
 * company-scoped HR administrator read the events about the employees of the group's other companies. Events about no
 * employee, the group administrator's reads, and employees' and managers' reads are unchanged.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - P1 employed in C1, P2 employed in C2; PT, whose C1 employment ended and who is now employed in C2;
 *  - events seeded by the owner: one about no employee, one about P1's employment, one about P2's;
 *  - H1, an HR administrator scoped to C1; G, a group-wide HR administrator; E, P1's own login (Employee role).
 * Everything is read and written as the restricted application role through withTenant; row security is not mocked. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {appendEvent} from '../db/events';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee} from '../core/org';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {deleteTerminationReason,saveTerminationReason} from '../core/termination-reason-catalog';
import {DIGEST_10390,DIGEST_12130,DIGEST_12370,DIGEST_8040,MIGRATION_10390,MIGRATION_12130,MIGRATION_12300,MIGRATION_12360,NEW_USING_10390,OLD_USING_10390} from './helpers/domain-event-scope-10390';

const HIRED='2024-01-02';
const PROBE='fictional-scope-10390';
type Ev='none'|'c1'|'c2';
let b:Base,c2:string,c2dept:string;
const emp:Record<'P1'|'P2'|'PTc1'|'PTc2',string>={} as never;
const ev:Record<Ev,string>={} as never;
let ptPerson:string,H1:SessionContext,G:SessionContext,E:SessionContext;
const group=(base:Base):SessionContext=>({tenantId:base.tenantId,userId:base.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]});

async function hire(name:string,companyId:string,departmentId:string){
 return hireEmployee({...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]},
  {person:{fullName:name,primaryEmail:`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@scope10390.test`},companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
}
async function login(personId:string,role:'employee'|'hr_admin',companyId:string|null):Promise<SessionContext>{
 const userId=await createAppUser(b.tenantId,personId,role);
 await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${userId}::uuid and role=${role}`);
 return {...await entitledCtx(b,[role]),userId,personId,roles:[role],grants:[{role,companyId}]};
}
async function seedEvent(aggregateType:string,subjectEmploymentId:string|null,payload:Record<string,unknown>={}):Promise<string>{
 const [row]=await owner.db.insert(schema.domainEvent).values({tenantId:b.tenantId,aggregateType,aggregateId:randomUUID(),eventType:`${aggregateType}.recorded`,
  actorType:'system',subjectEmploymentId,payload}).returning({id:schema.domainEvent.id});
 return row.id;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 c2=(await createCompany(group(b),{legalName:'Fictional Scope 10390 Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 c2dept=(await createDepartment(group(b),{companyId:c2,name:'Fictional Scope 10390 Operations'})).id;
 const p1=await hire('Scope Event Person One',b.companyId,b.deptA);emp.P1=p1.employmentId;
 const p2=await hire('Scope Event Person Two',c2,c2dept);emp.P2=p2.employmentId;
 // PT moved from C1 to C2: the C1 employment ended, the C2 one is active (a transfer between companies, or a rehire).
 const pt=await hire('Scope Event Person Transferred',b.companyId,b.deptA);ptPerson=pt.personId;emp.PTc1=pt.employmentId;
 await owner.db.execute(sql`update public.employment set terminated_on='2025-06-30' where id=${emp.PTc1}::uuid`);
 const [c2emp]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:ptPerson,companyId:c2,employeeCode:`S1039-${randomUUID().slice(0,6)}`,hiredOn:'2025-07-01'}).returning({id:schema.employment.id});
 emp.PTc2=c2emp.id;
 ev.none=await seedEvent(PROBE,null);
 ev.c1=await seedEvent(PROBE,emp.P1);
 ev.c2=await seedEvent(PROBE,emp.P2);
 const h1=await hire('Scope Event C1 Administrator',b.companyId,b.deptB);H1=await login(h1.personId,'hr_admin',b.companyId);
 const g=await hire('Scope Event Group Administrator',b.companyId,b.deptB);G=await login(g.personId,'hr_admin',null);
 E=await login(p1.personId,'employee',null);
},300_000);
afterAll(closeAll);

const EVENTS:readonly Ev[]=['none','c1','c2'];
async function visible(ctx:SessionContext):Promise<Ev[]>{
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select id::text as id from domain_event where aggregate_type=${PROBE}`));
 return EVENTS.filter(k=>rows.some(r=>r.id===ev[k]));
}
const ROLLBACK=new Error('rollback');
const codeOf=(error:unknown):string=>{let e=error as {code?:string;cause?:unknown}|undefined;for(let i=0;e&&i<5;i++){if(typeof e.code==='string')return e.code;e=e.cause as typeof e;}return 'unknown';};
/** One event written with RETURNING (appendEvent's returnId, as every returning writer does) as `ctx`, rolled back. */
async function returningWrite(ctx:SessionContext,subjectEmploymentId:string|null):Promise<string>{
 try{
  await withTenant(ctx,async tx=>{
   const id=await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:PROBE,aggregateId:randomUUID(),eventType:`${PROBE}.written`,
    actor:{type:'user',id:ctx.userId!},subjectEmploymentId,payload:{}},{returnId:true});
   expect(typeof id).toBe('string');
   throw ROLLBACK;
  });
 }catch(error){return error===ROLLBACK?'ok':codeOf(error);}
 return 'ok';
}
/** The persona's reads under the OLD (0515) text, swapped in a rolled-back transaction as the owner: proves the new
 * result is a narrowing of what the persona read before, not an empty fixture. */
async function visibleUnderOld(ctx:SessionContext):Promise<Ev[]>{
 let out:Ev[]=[];
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`alter policy domain_event_read on public.domain_event using (${OLD_USING_10390})`);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),set_config('app.grants',$4,true)`,
    [ctx.tenantId,ctx.userId??'',(ctx.roles??[]).join(','),JSON.stringify(ctx.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   const rows=await tx.unsafe(`select id::text as id from domain_event where aggregate_type=$1`,[PROBE]) as unknown as {id:string}[];
   out=EVENTS.filter(k=>rows.some(r=>r.id===ev[k]));
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out;
}

describe('10390: domain_event_read follows the HR administrator\'s companies for events about an employee',()=>{
 it('installs exactly the migration\'s text, which keeps every other arm of the old one',async()=>{
  const [row]=await owner.client<{q:string;cmd:string;roles:string;permissive:string}[]>`select qual as q,cmd,roles::text as roles,permissive from pg_policies
   where schemaname='public' and tablename='domain_event' and policyname='domain_event_read'`;
  const deparse=async(text:string)=>{let q='';try{await owner.client.begin(async tx=>{
   await tx.unsafe(`create policy domain_event_scope_10390_probe on public.domain_event for select using (${text})`);
   [{q}]=await tx<{q:string}[]>`select qual as q from pg_policies where policyname='domain_event_scope_10390_probe'`;throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)throw e;}return q;};
  expect(row.q).toBe(await deparse(NEW_USING_10390));
  expect({cmd:row.cmd,roles:row.roles,permissive:row.permissive}).toEqual({cmd:'SELECT',roles:'{public}',permissive:'PERMISSIVE'});
  // Only the bare administrator arm changed: the rest of the old text, byte for byte.
  const admin10390='((SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (subject_employment_id IS NULL)))';
  expect(OLD_USING_10390.split('app.is_admin()')).toHaveLength(2);
  expect(NEW_USING_10390).toBe(OLD_USING_10390.replace('app.is_admin()',admin10390));
  expect(MIGRATION_10390.match(/^ALTER POLICY /gm)).toHaveLength(1);
 });

 it('a company-scoped administrator reads events about no employee and about their own companies\' employees, not another company\'s',async()=>{
  expect(await visibleUnderOld(H1)).toEqual(['none','c1','c2']);
  expect(await visible(H1)).toEqual(['none','c1']);
 });
 it('the group administrator still reads every event; an employee still reads only events about themselves',async()=>{
  expect(await visible(G)).toEqual(['none','c1','c2']);
  expect(await visibleUnderOld(E)).toEqual(['c1']);
  expect(await visible(E)).toEqual(['c1']);
 });

 it('writers that read their event back keep working for the administrator\'s own companies and for events about no employee',async()=>{
  expect(await returningWrite(H1,null)).toBe('ok');
  expect(await returningWrite(H1,emp.P1)).toBe('ok');
  expect(await returningWrite(G,emp.P2)).toBe('ok');
  expect(await returningWrite(E,emp.P1)).toBe('ok');
  // An event about another company's employee, read back by a C1 administrator, is refused (the ADR lists the writers
  // that could ask for one: none reachable from a screen).
  expect(await returningWrite(H1,emp.P2)).toBe('42501');
 });

 it('a statutory save for a transferred person picks the employment the administrator can see as the event\'s subject',async()=>{
  // localization/my/statutory.ts reads its event back; its subject comes from subjectEmploymentForPerson, which reads
  // employment under the caller's row security, so the C1 administrator's pick is PT's (ended) C1 employment.
  await setStatutoryProfileMY(H1,{personId:ptPerson,icNumber:'900101'+String(100000+Math.floor(Math.random()*899999)).slice(0,6)} as Parameters<typeof setStatutoryProfileMY>[1]);
  const [row]=await owner.client<{s:string|null}[]>`select subject_employment_id::text as s from domain_event
   where tenant_id=${b.tenantId}::uuid and event_type in ('statutory.my.created','statutory.my.updated') and payload->>'personId'=${ptPerson}
   order by sequence desc limit 1`;
  expect(row?.s).toBe(emp.PTc1);
 });

 it('termination reasons and movement types used only on another company\'s events still count as in use',async()=>{
  const {code}=await saveTerminationReason(G,{label:'Fictional scope 10390 reason',category:'other'});
  await seedEvent('employment',emp.P2,{terminationReasonCode:code});
  await seedEvent('employment',emp.P2,{movement:{type:'fictional_scope_10390_type'}});
  const codes=async(ctx:SessionContext,catalogue:string)=>(await withTenant(ctx,tx=>tx.execute<{c:string[]}>(sql`select app.catalogue_codes_in_history(${catalogue}) as c`)))[0].c;
  // The C1 administrator's own read cannot see those events, the definer count can.
  const own=await withTenant(H1,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from domain_event where payload->>'terminationReasonCode'=${code}`));
  expect(own[0].n).toBe(0);
  expect(await codes(H1,'termination_reason')).toContain(code);
  expect(await codes(H1,'movement_type')).toContain('fictional_scope_10390_type');
  expect(await codes(E,'termination_reason')).toEqual([]);
  await expect(deleteTerminationReason(H1,code)).rejects.toThrow(/already used by recorded terminations/);
 });

 it('writes the 360 card-event rule without the verifier setting once the chain is read by its own function',async()=>{
  const statements=MIGRATION_12130.split('--> statement-breakpoint').filter(text=>/CREATE POLICY onehr_feedback_event_read|\$onehr_feedback_event_12130_chain\$/.test(text));
  let rule='';
  await owner.client.begin(async tx=>{
   await tx.unsafe(`do $stub$ begin if to_regprocedure('app.verify_audit_chain()') is null then
    create function app.verify_audit_chain() returns integer language sql as 'select 1'; end if; end $stub$`);
   await tx.unsafe('drop policy onehr_feedback_event_read on public.domain_event');
   for(const text of statements)await tx.unsafe(text);
   [{rule}]=await tx<{rule:string}[]>`select qual as rule from pg_policies where schemaname='public' and tablename='domain_event' and policyname='onehr_feedback_event_read'`;
   throw new Error('rolled back');
  }).catch((error:Error)=>{if(error.message!=='rolled back')throw error;});
  expect(rule).toContain('onehr.feedback-submitted');
  expect(rule).toContain('super_admin');
  expect(rule).not.toContain('audit_chain_verification');
 });

 it('moves the Audit Trail anchors\' pin with the rule, so they keep serving and offer nothing the caller cannot read',async()=>{
  const [state]=await owner.client<{d:string;held:boolean}[]>`select app.audit_filter_policy_digest() as d,app.audit_filter_pins_hold() as held`;
  console.info('[10390 digest]',state.d);
  expect(state.d).not.toBe(DIGEST_8040);
  // 12130, then 12300 to 12370, each add a rule on the event table and pin the next digest.
  expect(MIGRATION_12130).toContain(DIGEST_10390!);
  expect(MIGRATION_12300).toContain(DIGEST_12130!);
  expect(state.d).toBe(DIGEST_12370);
  expect(state.held).toBe(true);
  // A payload-company event of C1 about C2's employee: hidden from the C1 administrator's read, so the anchors' record
  // types must not offer it; one about no employee stays offered.
  await seedEvent(`${PROBE}-payload-foreign`,emp.P2,{companyId:b.companyId});
  await seedEvent(`${PROBE}-payload-none`,null,{companyId:b.companyId});
  const anchors=await withTenant(H1,tx=>tx.execute<{kind:string;key_types:string[]|null}>(sql`select kind,key_types from app.audit_filter_anchor_set()`));
  expect(anchors[0].kind).toBe('admin');
  expect(anchors[0].key_types??[]).toContain(`${PROBE}-payload-none`);
  expect(anchors[0].key_types??[]).not.toContain(`${PROBE}-payload-foreign`);
  const types=await withTenant(H1,tx=>tx.execute<{anchored:string[]|null;legacy:string[]}>(sql`select app.audit_filter_types_anchored() as anchored,
   array(select app.audit_filter_types_legacy()) as legacy`));
  expect(types[0].anchored).not.toBeNull();
  expect(types[0].anchored).toEqual(types[0].legacy);
  expect(types[0].legacy).not.toContain(`${PROBE}-payload-foreign`);
 });

 describe('the 360 card-event rule stated again after the plan stream (12360)',()=>{
  const KIND='onehr.feedback-declined';
  const CLEAN=`event_type NOT IN ('onehr.feedback-submitted','onehr.feedback-declined') OR (SELECT EXISTS(SELECT 1 FROM app.current_grants() g WHERE g.role='super_admin' AND g.company_id IS NULL))`;
  const SETTING=`${CLEAN} OR (current_setting('app.audit_chain_verification',true)='on' AND (SELECT app.is_group_admin()))`;
  // 12350 on the plan stream: the chain is read by its own function; the rule is rewritten only if it is there.
  const reader=`create or replace function app.verify_audit_chain() returns integer language sql as 'select 1'`;
  const drop='drop policy if exists onehr_feedback_event_read on public.domain_event';
  const write=(rule:string)=>`create policy onehr_feedback_event_read on public.domain_event as restrictive for select to ai_hr_app using(${rule})`;
  const rewrite=`alter policy onehr_feedback_event_read on public.domain_event using(${CLEAN})`;
  const state=MIGRATION_12360.split('--> statement-breakpoint');
  const S=():SessionContext=>({...G,roles:['super_admin'],grants:[{role:'super_admin',companyId:null}]});
  /** Runs the steps in the owner's transaction, then reads one declined card's event as each caller, and puts all of it back. */
  async function after(steps:string[]){
   const seen={hr:-1,hrWithSetting:-1,super:-1,rule:''};
   await owner.client.begin(async tx=>{
    for(const text of steps)await tx.unsafe(text);
    const aggregate=randomUUID();
    await tx`insert into public.domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,payload) values(${b.tenantId},'onehr',${aggregate},${KIND},'system','{}'::jsonb)`;
    [{rule:seen.rule}]=await tx<{rule:string}[]>`select coalesce(max(qual),'') as rule from pg_policies where schemaname='public' and tablename='domain_event' and policyname='onehr_feedback_event_read'`;
    const count=async(ctx:SessionContext,setting:'on'|'')=>{
     await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId},true),set_config('app.roles',${ctx.roles.join(',')},true),
      set_config('app.grants',${JSON.stringify(ctx.grants)},true),set_config('app.audit_chain_verification',${setting},true)`;
     await tx.unsafe('set local role ai_hr_app');
     const [{n}]=await tx<{n:number}[]>`select count(*)::int as n from public.domain_event where aggregate_id=${aggregate}`;
     await tx.unsafe('reset role');
     return n;
    };
    seen.hr=await count(G,'');seen.hrWithSetting=await count(G,'on');seen.super=await count(S(),'');
    throw new Error('rolled back');
   }).catch((error:Error)=>{if(error.message!=='rolled back')throw error;});
   return seen;
  }
  const closed={hr:0,hrWithSetting:0,super:1};

  it('writes the rule where the plan stream came first and it was never there',async()=>{
   expect(await after([reader,drop])).toMatchObject({hr:1,hrWithSetting:1,super:1});
   const seen=await after([reader,drop,...state]);
   expect(seen).toMatchObject(closed);
   expect(seen.rule).not.toContain('audit_chain_verification');
  });
  it('answers only the super administrator, whichever of 12130 and 12350 was applied first',async()=>{
   expect(await after([reader,drop,write(SETTING)])).toMatchObject({hr:0,hrWithSetting:1,super:1});
   const seen=await after([reader,drop,write(SETTING),...state]);
   expect(seen).toMatchObject(closed);
   expect(seen.rule).not.toContain('audit_chain_verification');
  });
  it('leaves the same rule where the 360 stream came first, applied once or twice',async()=>{
   const first=await after([drop,write(SETTING),reader,rewrite]);
   expect(first).toMatchObject(closed);
   expect(await after([drop,write(SETTING),reader,rewrite,...state])).toEqual(first);
   expect(await after([drop,write(SETTING),reader,rewrite,...state,...state])).toEqual(first);
  });
  it('leaves the rule as it is while the chain is still read as the caller',async()=>{
   const before=await after([]);
   expect(await after(state)).toEqual(before);
  });
  it('keeps the 360 closing and the plan year together in the Talent Box evidence',async()=>{
   let body='',alone='';
   const text=`select prosrc from pg_proc where oid='app.assessment_talent_source(uuid,uuid)'::regprocedure`;
   await owner.client.begin(async tx=>{
    for(const step of state)await tx.unsafe(step);
    [{prosrc:alone}]=await tx.unsafe(text);
    await tx.unsafe(`do $stub$ begin if to_regprocedure('app.onehr_plan_year(uuid)') is null then
     create function app.onehr_plan_year(uuid) returns integer language sql as 'select 2027'; end if; end $stub$`);
    for(const step of state)await tx.unsafe(step);
    [{prosrc:body}]=await tx.unsafe(text);
    throw new Error('rolled back');
   }).catch((error:Error)=>{if(error.message!=='rolled back')throw error;});
   const rule=/\s+AND app\.onehr_plan_year\(profile\.review_id\)=a\.plan_year/;
   expect(body).toMatch(rule);
   // Otherwise it is the 360 stream's own body, word for word.
   expect(body.replace(rule,'')).toBe(alone.replace(rule,''));
   expect(alone.match(/AND a\.shown/g)).toHaveLength(2);
  });
 });
});
