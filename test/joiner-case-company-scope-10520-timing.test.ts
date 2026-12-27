/** Migration 10520 access-rule timing at group scale (ADR 0181 rule 2; ratchet policy-rewrite-evidence.json).
 *
 * 10520 narrows the group-wide reader arms of the joiner case, history, note, seen and notice rules to the caller's companies.
 * On the 71-company fixture (buildScaleFixture) with 1,200 joiner cases, a revision, a note and a notice each, as ai_hr_app
 * under row security with JIT off, this EXPLAIN ANALYZEs each read under the old (0564 / 0713, with the old participant body)
 * and the new (installed) rules, for the group administrator, the administrator granted all 71 companies one by one, a
 * one-company administrator, a viewing group member and an employee with one task on another company's case. Every read has an
 * absolute ceiling. The new rules may not cost much more than the old ones, with one known exception: a one-company reader
 * (administrator or viewing group member) counting a WHOLE table. Their old read was cheap only through the arm that showed
 * every company; now each case of another company is asked whether they have work on it (app.onboarding_participant, about a
 * third of a millisecond), as every ordinary employee's read already was. The list and the menu count name
 * the caller's companies in the statement ('own companies'), which must stay as cheap as before. Counts are the fixture's own. Every measurement is
 * printed as one POLICY_TIMING_10520 line. Fictional data only. */
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {onboardingContext,onboardingSaveConfig,v9Setup} from '../packs/lifecycle/service';
import {closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS={executionMs:4000,planningMs:400},CASES=1200,CASE_TIMEOUT=900_000;
const migration=(name:string)=>readFileSync(`db/migrations/${name}.sql`,'utf8');
const T='tenant_id=app.current_tenant_id()';
/** The replaced rules, and the participant body whose first arm 10520 removes. */
const OLD=[
 migration('0564_onboarding_v31').match(/CREATE (?:OR REPLACE )?FUNCTION app\.onboarding_participant\([\s\S]*?\$\$;/)![0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'),
 `alter policy onb_case_read on public.lc_onboarding_case using (${T} and (app.onboarding_participant(id) or app.is_admin_for(company_id)))`,
 `create policy onb_v9_group_read on public.lc_onboarding_case for select using (${T} and (app.onboarding_v9_page_reader() or app.onboarding_v9_record_reader()))`,
 `alter policy onb_revision_read on public.lc_onboarding_case_revision using (${T} and (app.onboarding_participant(case_id) or app.is_admin_for(company_id)))`,
 `alter policy onb_v9_note_read on public.lc_onboarding_note using (${T} and app.onboarding_v9_sections()->>'notes'='view')`,
 `alter policy onb_notice_read on public.lc_onboarding_notice using (${T} and user_id=app.current_user_id() and app.onboarding_participant(case_id))`,
];
const STATEMENTS=[
 ['cases','select count(*)::int as n from lc_onboarding_case'],
 // What the list and the menu count ask (onboardingCompanyCases, packs/lifecycle/onboarding/navigation-count.ts).
 ['own companies','select count(*)::int as n from lc_onboarding_case where company_id = any((select app.onboarding_company_ids())::uuid[])'],
 ['one case',"select count(*)::int as n from lc_onboarding_case where id='$CASE'"],
 ['history','select count(*)::int as n from lc_onboarding_case_revision'],
 ['notes','select count(*)::int as n from lc_onboarding_note'],
 ['notices','select count(*)::int as n from lc_onboarding_notice'],
] as const;
type Persona='group'|'multi'|'single'|'viewer'|'worker';
let b:Base,fixture:ScaleFixture,ctx:Record<Persona,SessionContext>,ownCase:string,own:number,companyCases:Map<string,number>;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'lifecycle','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const t=b.tenantId,{group,multi,single}=fixture.personas;
 const people=await owner.client<{person:string}[]>`select e.person_id::text as person from employment e where e.tenant_id=${t}::uuid and e.company_id=${fixture.singleCompanyId}::uuid
  and e.terminated_on is null and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit 2`;
 expect(people).toHaveLength(2);
 const employee=async(person:string):Promise<SessionContext>=>({...single,userId:await createAppUser(t,person,'employee'),personId:person,roles:['employee'],grants:[{role:'employee',companyId:null}]});
 ctx={group,multi,single,viewer:await employee(people[0].person),worker:await employee(people[1].person)};
 await v9Setup(group);
 const context=await onboardingContext(group);
 context.config.access.onboarding=[...new Set([...context.config.access.onboarding,group.userId!,multi.userId!,single.userId!])];
 context.config.groups.push({id:'scale-viewers',name:'Fictional scale viewers',members:[ctx.viewer.userId!],limit:0});
 context.config.access.joinerViewGroups=['scale-viewers'];context.config.access.joinerSections={'scale-viewers':{preset:'full'}};
 await onboardingSaveConfig(group,context.revision,context.config);
 const shape=JSON.stringify({state:'submitted',personnelStatus:'Active',source:{fullName:'Fictional scale joiner',joinDate:'2026-12-01'},local:{},notes:'',history:[],
  tasks:Array.from({length:8},(_,i)=>({id:`task-${i}`,name:'Fictional task',by:'group',group:'fictional-crew',status:'todo',assignee:null})),
  requisitions:[{id:'req',cancelledAt:null,handedAt:null,items:Array.from({length:4},(_,i)=>({id:`item-${i}`,team:'fictional-crew',steps:[{group:'fictional-crew',user:null,status:'pending'}]}))}]});
 const inserted=await owner.client<{id:string;company:string}[]>`insert into lc_onboarding_case(tenant_id,company_id,data)
  select ${t}::uuid,(${[...fixture.companyIds]}::uuid[])[1+(n%${fixture.companyIds.length}::int)],${shape}::text::jsonb||jsonb_build_object('number','OB-SCALE-'||n)
  from generate_series(1,${CASES}::int) n returning id,company_id::text as company`;
 companyCases=new Map();for(const row of inserted)companyCases.set(row.company,(companyCases.get(row.company)??0)+1);
 own=companyCases.get(fixture.singleCompanyId)!;ownCase=inserted.find(row=>row.company===fixture.singleCompanyId)!.id;
 const work=inserted.find(row=>row.company!==fixture.singleCompanyId)!.id;
 await owner.client`update lc_onboarding_case set data=jsonb_set(data,'{tasks,0,assignee}',to_jsonb(${ctx.worker.userId!}::text)) where id=${work}::uuid`;
 await owner.client`insert into lc_onboarding_case_revision(case_id,revision,tenant_id,company_id,data) select id,1,tenant_id,company_id,data from lc_onboarding_case where tenant_id=${t}::uuid on conflict do nothing`;
 await owner.client`insert into lc_onboarding_note(tenant_id,case_id,data) select tenant_id,id,jsonb_build_object('by',${group.userId!}::text,'body','Fictional note','mentions','[]'::jsonb,'context','case') from lc_onboarding_case where tenant_id=${t}::uuid`;
 for(const persona of Object.values(ctx))await owner.client`insert into lc_onboarding_notice(tenant_id,user_id,case_id,kind,occurrence)
  select tenant_id,${persona.userId!}::uuid,id,'fictional','scale-'||id from lc_onboarding_case where tenant_id=${t}::uuid`;
 await owner.client.unsafe('analyze public.employment, public.app_user, public.company, public.lc_onboarding_case, public.lc_onboarding_case_revision, public.lc_onboarding_note, public.lc_onboarding_notice');
},CASE_TIMEOUT);
afterAll(closeAll);

type Timed={n:number;executionMs:number;planningMs:number};
const ROLLBACK=new Error('rollback the rule swap');
/** One read under the old or the installed rules, as ai_hr_app with the persona's claims, in a transaction rolled back after. */
async function timed(who:SessionContext,rule:'old'|'new',template:string):Promise<Timed>{
 let out:Timed|undefined;const statement=template.replace('$CASE',ownCase);
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '120s'`);
   if(rule==='old')for(const text of OLD)await tx.unsafe(text);
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),
    set_config('app.grants',$4,true),set_config('jit','off',true)`,[who.tenantId,who.userId??'',(who.roles??[]).join(','),JSON.stringify(who.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   const [count]=await tx.unsafe(statement) as unknown as {n:number}[];
   await tx.unsafe(`explain (analyze, format json) ${statement}`);
   const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`);
   const plan=((rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{'Execution Time':number;'Planning Time':number}])[0];
   out={n:count.n,executionMs:plan['Execution Time'],planningMs:plan['Planning Time']};
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)throw error;}
 return out!;
}

describe('10520 old vs new joiner rules at group scale (71 companies, 1,200 cases)',()=>{
 it('stays bounded for every persona, costs no more than the old rules, and narrows the one-company readers only',async()=>{
  expect(fixture.companyIds).toHaveLength(71);expect(own).toBeGreaterThan(0);expect(own).toBeLessThan(CASES);
  const round=(n:number)=>Math.round(n*100)/100;
  // [old, new] rows of a whole-table read. Notes had no case arm for a worker without a mention; history never opened to viewers.
  const rows:Record<Persona,Record<string,readonly [number,number]>>={
   group:{cases:[CASES,CASES],'own companies':[CASES,CASES],'one case':[1,1],history:[CASES,CASES],notes:[CASES,CASES],notices:[CASES,CASES]},
   multi:{cases:[CASES,CASES],'own companies':[CASES,CASES],'one case':[1,1],history:[CASES,CASES],notes:[CASES,CASES],notices:[CASES,CASES]},
   single:{cases:[CASES,own],'own companies':[own,own],'one case':[1,1],history:[CASES,own],notes:[CASES,own],notices:[CASES,own]},
   viewer:{cases:[CASES,own],'own companies':[own,own],'one case':[1,1],history:[0,0],notes:[CASES,own],notices:[0,0]},
   worker:{cases:[1,1],'own companies':[0,0],'one case':[0,0],history:[1,1],notes:[1,1],notices:[1,1]},
  };
  for(const persona of ['group','multi','single','viewer','worker'] as const)for(const [label,statement] of STATEMENTS){
   await measureAgainWhenSlow(`${persona} ${label}`,async within=>{
    const before=await timed(ctx[persona],'old',statement),after=await timed(ctx[persona],'new',statement);
    for(const [rule,t] of [['old',before],['new',after]] as const)
     console.log('POLICY_TIMING_10520 '+JSON.stringify({persona,label,rule,count:t.n,executionMs:round(t.executionMs),planningMs:round(t.planningMs)}));
    expect([before.n,after.n],`${persona} ${label}: rows`).toEqual(rows[persona][label]);
    within(`${persona} ${label}: execution ms`,after.executionMs,LIMITS.executionMs);
    within(`${persona} ${label}: planning ms`,after.planningMs,LIMITS.planningMs);
    const wholeTable=(persona==='single'||persona==='viewer')&&label!=='own companies'&&label!=='one case';
    if(!wholeTable)within(`${persona} ${label}: the new rules cost no more than the old`,after.executionMs,before.executionMs*1.5+25);
   });
  }
 },CASE_TIMEOUT);
});
