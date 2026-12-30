/** Who may DELETE a row (migration 10650_delete_admin_rules, docs/adr/2026-12-24-delete-admin-rules.md).
 *
 * PostgreSQL never reads a rule's WITH CHECK for a DELETE. 65 tables tested the administrator only there, so everybody who
 * could see a row could delete it. 10650 adds one restrictive DELETE rule to each, for the application role.
 *
 *  §1 the catalogue: the rules installed are the ones listed here, and no table the application role may delete from has the
 *     gap. The check finds exactly these 65 tables again when the rules are taken away, so it can see a new one. A new table
 *     that fails here needs a restrictive DELETE rule (or a USING that names who may delete); never an entry in WAITING.
 *  §2 every table, one row of a fictional employee's or company's: the employee, their manager, a payroll partner, an
 *     administrator of another company, of another tenant, the company's own administrator and a group administrator. Who
 *     deletes it with the rule, that somebody without the right could before, and that SELECT, INSERT and UPDATE answer
 *     each of them the same with the rule and without it;
 *  §3 the rows whose answer depends on more than the company;
 *  §4 the services: a delete the database refuses is never reported as done, and a leave type still goes with its settings.
 *
 * The rows of §2 are generated from the catalogue in a transaction that is always rolled back, with triggers and foreign
 * keys off and the table's CHECK constraints dropped inside it, so that only row security answers. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {deleteLeaveType} from '../core/admin';
import {clearEaOverride,EaOverrideError} from '../core/ea-override';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,harnessSnapshot,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

type Who='employee'|'manager'|'partner'|'otherCompany'|'otherTenant'|'ownCompany'|'group';
const WHO:readonly Who[]=['employee','manager','partner','otherCompany','otherTenant','ownCompany','group'];
/** Who deletes a row, by the rule of its table. Set-up without a company belongs to every administrator of the tenant. */
const MAY={
 anyAdministrator:['otherCompany','ownCompany','group'],
 companyAdministrator:['ownCompany','group'],
 payrollAdministrator:['partner','ownCompany','group'],
 groupAdministrator:['group'],
} as const satisfies Record<string,readonly Who[]>;
const RULES:Record<keyof typeof MAY,readonly string[]>={
 anyAdministrator:['attendance_rule','attendance_rule_ot_row','claim_form_field','claim_item','claim_mileage_rate','claim_policy','claim_type',
  'dashboard_card_config','entitlement_eligibility_rule','entitlement_template','holiday','holiday_group','holiday_group_holiday','leave_approval_template',
  'leave_entitlement_recalc_audit','leave_generation_run','leave_generation_run_item','leave_shared_group','leave_shared_group_member',
  'leave_shared_group_reset_archive','movement_event_type','pay_component','payroll_import_code','reporting_line','reporting_line_scope','shift',
  'shift_ot_window','tenant_counter'],
 companyAdministrator:['attendance_allowance_policy','company_logo','company_statutory_my','leave_encashment_policy','payroll_policy','toil_policy',
  'business_unit','cost_center','department','position','leave_approval_policy','employee_id_config',
  'ea_override','employee_clocking_location','employee_cp38','employee_loan','loan_repayment','employee_qualification','employment_pay_component',
  'employment_review_reminder','employment_shift_arrangement','leave_encashment_snapshot','review_document','attendance_day_adjustment',
  'employee_dependent','person_emergency_contact','person_photo','employee_statutory_my','person','assignment','employment'],
 payrollAdministrator:['attendance_policy','payroll_cycle','pay_period','payroll_batch','payslip'],
 groupAdministrator:['app_user'],
};
const TABLES=Object.values(RULES).flat().sort();
/** Tables that had a rule of this name and kind before 10650. */
const EARLIER=['company','compensation','leave_year_config','roster_assignment'];
/** Tables with the gap that the owner has still to decide on. This list only shrinks. */
const WAITING=['leave_adjustment_batch','pcb_payment'];

let b:Base,otherCompanyId:string,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string};
let batchId:string,periodId:string,assignmentId:string,employeeUserId:string;
const ctx={} as Record<Who,SessionContext>,identity={} as Record<Who,Captured>;
const ROLLBACK=new Error('rolled back on purpose');
type Sql=typeof owner.client;

async function login(tenantId:string,personId:string|null,role:string,companyId:string|null):Promise<SessionContext>{
 const [u]=await owner.db.insert(schema.appUser).values({tenantId,workosUserId:`user_${randomUUID()}`,personId}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId,appUserId:u.id,role:role as 'hr_admin',companyId});
 return {tenantId,userId:u.id,...(personId?{personId}:{}),roles:[role],grants:[{role,companyId}],entitlements:harnessSnapshot(tenantId)} as SessionContext;
}
async function identityOf(session:SessionContext):Promise<Captured>{
 const {statements}=await observeStatements(()=>withTenant(session,tx=>tx.select({id:schema.company.id}).from(schema.company).limit(1)));
 const found=statements.find(s=>isIdentityStatement(s.sql));
 expect(found,'the session’s identity statement').toBeTruthy();
 return found!;
}
async function hire(name:string){
 const h=await hireEmployee(adminCtx(b),{person:{fullName:`Fictional ${name}`,primaryEmail:`${name.toLowerCase()}_${randomUUID().slice(0,8)}@fixture.test`},
  companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 return {employmentId:h.employmentId,personId:h.personId};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 const elsewhere=await seedBase();
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Company'}).returning({id:schema.company.id});
 otherCompanyId=other.id;
 subject=await hire('Subject');manager=await hire('Manager');
 await owner.db.insert(schema.reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:subject.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2024-01-01'});
 const [period]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period:'2026-01',status:'open'} as never).returning({id:schema.payPeriod.id});
 periodId=period.id;
 const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:periodId,payPeriod:'2026-01',batchDate:'2026-01-28',status:'processed',employeeCount:1} as never).returning({id:schema.payrollBatch.id});
 batchId=batch.id;
 const [placed]=await owner.db.select({id:schema.assignment.id}).from(schema.assignment).where(eq(schema.assignment.employmentId,subject.employmentId));
 assignmentId=placed.id;
 ctx.employee=await login(b.tenantId,subject.personId,'employee',null);employeeUserId=ctx.employee.userId!;
 ctx.manager=await login(b.tenantId,manager.personId,'manager',null);
 ctx.partner=await login(b.tenantId,null,'payroll_partner',b.companyId);
 ctx.otherCompany=await login(b.tenantId,null,'hr_admin',otherCompanyId);
 ctx.otherTenant=await login(elsewhere.tenantId,null,'hr_admin',null);
 ctx.ownCompany=await login(b.tenantId,null,'hr_admin',b.companyId);
 ctx.group=await login(b.tenantId,null,'hr_admin',null);
 for(const who of WHO)identity[who]=await identityOf(ctx[who]);
},120_000);
afterAll(closeAll);

/** Every DELETE the application role is granted whose rules let a session delete a row it may see but not write. */
async function gaps(q:Sql):Promise<string[]>{
 const rows=await q<{tbl:string;permissive:boolean;cmd:string;qual:string|null;chk:string|null}[]>`
  select n.nspname||'.'||c.relname as tbl,p.polpermissive as permissive,p.polcmd::text as cmd,
   regexp_replace(pg_get_expr(p.polqual,p.polrelid),'\\s+',' ','g') as qual,regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'\\s+',' ','g') as chk
  from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
  where c.relrowsecurity and has_table_privilege('ai_hr_app',c.oid,'DELETE') and p.polcmd in ('*','d')
   and p.polroles && array[0::oid,(select oid from pg_roles where rolname='ai_hr_app')]`;
 const administrator=/\b(is_admin|is_group_admin|is_admin_for|can_admin_\w+|admin_company_ids|payroll_admin_company_ids|onehr_admin|onehr_cycle_admin)\(/;
 // Who sees a row without administering it. In USING and not in WITH CHECK, it is the gap.
 const seers=['visible_employment_ids(','visible_person_ids(','is_self_person(','payroll_own_payslip_cycle_ids('];
 const tenantOnly=/^\(tenant_id = (app\.current_tenant_id\(\)|\( SELECT app\.current_tenant_id\(\) AS current_tenant_id\))\)$/;
 const housekeeping=/import_pending|payroll_history_hidden_rows/;
 const byTable=new Map<string,typeof rows[number][]>();
 for(const r of rows)byTable.set(r.tbl,[...byTable.get(r.tbl)??[],r]);
 return [...byTable].filter(([,policies])=>{
  if(policies.some(p=>!p.permissive&&/app\.(?!current_tenant_id)/.test(p.qual??'')&&!housekeeping.test(p.qual??'')))return false;
  return policies.some(p=>{
   if(!p.permissive)return false;
   const qual=p.qual??'',chk=p.chk??'';
   if(tenantOnly.test(qual))return true;
   // An employee's own applications: whoever sees one may also write it, by design.
   if(p.cmd!=='*'||!administrator.test(chk)||chk.includes('can_see_employment('))return false;
   return !administrator.test(qual)||seers.some(s=>qual.includes(s)&&!chk.includes(s));
  });
 }).map(([tbl])=>tbl.replace(/^public\./,'')).sort();
}

describe('§1 the catalogue',()=>{
 it('one restrictive DELETE rule per table, for the application role only',async()=>{
  const installed=await owner.client<{t:string;permissive:string;cmd:string;roles:string;chk:string|null}[]>`
   select tablename::text as t,permissive,cmd,roles::text as roles,with_check as chk from pg_policies where schemaname='public' and policyname=tablename||'_delete_admin' and tablename<>all(${EARLIER}::text[]) order by 1`;
  expect(TABLES).toHaveLength(65);
  expect(new Set(TABLES).size).toBe(65);
  expect([...installed].map(r=>r.t).sort()).toEqual(TABLES);
  for(const r of installed)expect(r,r.t).toMatchObject({permissive:'RESTRICTIVE',cmd:'DELETE',roles:'{ai_hr_app}',chk:null});
 });

 it('no table lets a session delete what it may only see, and the check sees the 65 when their rules are away',async()=>{
  expect(await gaps(owner.client),'a table that needs a restrictive DELETE rule (see docs/adr/2026-12-24-delete-admin-rules.md)').toEqual(WAITING);
  let without:string[]=[];
  await owner.client.begin(async tx=>{
   for(const t of TABLES)await tx.unsafe(`drop policy ${t}_delete_admin on public.${t}`);
   // 11060 (board 86f2a191) added a second restrictive DELETE rule to this one: whose companies a workflow is for.
   await tx.unsafe('drop policy leave_approval_template_scope_delete on public.leave_approval_template');
   without=await gaps(tx as unknown as Sql);
   throw ROLLBACK;
  }).catch(error=>{if(error!==ROLLBACK)throw error;});
  expect(without).toEqual([...TABLES,...WAITING].sort());
 },60_000);
});

type Column={name:string;type:string;kind:string;category:string;enumlabel:string|null;notnull:boolean;hasdefault:boolean;generated:boolean};
/** One row of `table`, every required column filled, written past triggers, keys and CHECK constraints. */
async function plant(tx:Sql,table:string,set:Record<string,string|null>):Promise<string>{
 const columns=await tx<Column[]>`select a.attname::text as name,format_type(a.atttypid,a.atttypmod) as type,t.typtype::text as kind,t.typcategory::text as category,
   (select e.enumlabel::text from pg_enum e where e.enumtypid=t.oid order by e.enumsortorder limit 1) as enumlabel,
   a.attnotnull as notnull,a.atthasdef as hasdefault,(a.attgenerated<>'' or a.attidentity<>'') as generated
  from pg_attribute a join pg_type t on t.oid=a.atttypid where a.attrelid=${`public.${table}`}::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`;
 const checks=await tx<{conname:string}[]>`select conname::text from pg_constraint where conrelid=${`public.${table}`}::regclass and contype='c'`;
 for(const c of checks)await tx.unsafe(`alter table public.${table} drop constraint "${c.conname}"`);
 const names:string[]=[],values:string[]=[],params:(string|null)[]=[];
 const known:Record<string,string>={tenant_id:b.tenantId,company_id:b.companyId,employment_id:subject.employmentId,person_id:subject.personId,
  subordinate_employment_id:subject.employmentId,batch_id:batchId,pay_period_id:periodId};
 for(const c of columns){
  if(c.generated)continue;
  let value:string|null|undefined=set[c.name];
  if(value===undefined&&c.name in known)value=known[c.name];
  if(value===undefined&&c.notnull&&!c.hasdefault){
   value=c.kind==='e'?c.enumlabel:c.type==='uuid'?randomUUID():c.category==='N'?'1':c.category==='B'?'false':c.category==='A'?'{}'
    :c.type==='date'?'2026-01-01':c.type.startsWith('timestamp')?'2026-01-01 00:00:00':c.type.startsWith('time')?'08:00':c.type.startsWith('json')?'{}'
    :c.type==='bytea'?'\\x00':c.type==='character(1)'?'x':'fictional';
  }
  if(value===undefined)continue;
  names.push(`"${c.name}"`);params.push(value);values.push(`$${params.length}::text::${c.type}`);
 }
 const [row]=await tx.unsafe(`insert into public.${table}(${names.join(',')}) values(${values.join(',')}) returning ctid::text as at,to_jsonb(${table}.*)->>'id' as id`,params as never[]) as unknown as {at:string;id:string|null}[];
 return row.id?`id='${row.id}'`:`ctid='${row.at}'`;
}
/** What a session gets for one statement: the number of rows, or the refusal. Nothing it does stays. */
async function attempt(tx:Sql,who:Who,statement:string):Promise<string>{
 let answer='';
 await (tx as unknown as {savepoint:(work:(sp:Sql)=>Promise<unknown>)=>Promise<unknown>}).savepoint(async sp=>{
  await sp.unsafe(identity[who].sql,identity[who].params as never[]);
  await sp.unsafe('set local role ai_hr_app');
  answer=String((await sp.unsafe(statement)).count);
  throw ROLLBACK;
 }).catch((error:unknown)=>{if(error!==ROLLBACK)answer=`refused ${(error as {code?:string}).code??String(error)}`;});
 return answer;
}
const existing=():Record<string,string>=>({person:`id='${subject.personId}'`,employment:`id='${subject.employmentId}'`,app_user:`id='${employeeUserId}'`,
 payroll_batch:`id='${batchId}'`,assignment:`id='${assignmentId}'`,pay_period:`id='${periodId}'`});
async function inScratch<T>(table:string,set:Record<string,string|null>,work:(tx:Sql,where:string)=>Promise<T>):Promise<T>{
 let out:T|undefined;
 await owner.client.begin(async raw=>{
  const tx=raw as unknown as Sql;
  await tx.unsafe('set local session_replication_role=replica');
  // An employee sees a run, its month and its cycle through a payslip of their own.
  if(['payroll_batch','pay_period','payroll_cycle'].includes(table))await plant(tx,'payslip',{});
  const where=existing()[table]??await plant(tx,table,set);
  if(table==='payroll_cycle')await tx.unsafe(`update public.payroll_batch set payroll_cycle_id=(select id from public.payroll_cycle where ${where}) where id='${batchId}'`);
  out=await work(tx,where);
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
const answers=async(tx:Sql,statement:string)=>{const out={} as Record<Who,string>;for(const who of WHO)out[who]=await attempt(tx,who,statement);return out;};
const allowed=(who:readonly Who[])=>Object.fromEntries(WHO.map(w=>[w,who.includes(w)?'1':'0'])) as Record<Who,string>;

describe('§2 every table',()=>{
 const cases=(Object.keys(RULES) as (keyof typeof MAY)[]).flatMap(rule=>RULES[rule].map(table=>[table,rule] as const));
 it.each(cases)('%s: %s',async(table,rule)=>{
  const seen=await inScratch(table,{},async(tx,where)=>{
   // An update that changes nothing still meets USING and WITH CHECK; the insert writes the same row again.
   const others=async()=>({
    select:await answers(tx,`select 1 from public.${table} where ${where}`),
    update:await answers(tx,`update public.${table} set tenant_id=tenant_id where ${where}`),
    insert:await (async()=>{
     const out={} as Record<Who,string>;
     const [{row}]=await tx.unsafe(`select to_jsonb(t.*)::text as row from public.${table} t where ${where}`) as unknown as {row:string}[];
     const columns=(await tx<{c:string}[]>`select string_agg(quote_ident(attname),',') as c from pg_attribute where attrelid=${`public.${table}`}::regclass and attnum>0 and not attisdropped and attgenerated='' and attidentity=''`)[0].c;
     await (tx as unknown as {savepoint:(work:(sp:Sql)=>Promise<unknown>)=>Promise<unknown>}).savepoint(async sp=>{
      if(!existing()[table])await sp.unsafe(`delete from public.${table} where ${where}`);
      const literal=row.replace(/'/g,"''");
      const fresh=existing()[table]?`jsonb_set('${literal}'::jsonb,'{id}',to_jsonb('${randomUUID()}'::text))`:`'${literal}'::jsonb`;
      for(const who of WHO)out[who]=await attempt(sp,who,`insert into public.${table}(${columns}) select ${columns} from jsonb_populate_record(null::public.${table},${fresh})`);
      throw ROLLBACK;
     }).catch(error=>{if(error!==ROLLBACK)throw error;});
     return out;
    })(),
   });
   const remove=()=>answers(tx,`delete from public.${table} where ${where}`);
   const now={remove:await remove(),others:await others()};
   await tx.unsafe(`drop policy ${table}_delete_admin on public.${table}`);
   return {now,before:{remove:await remove(),others:await others()}};
  });
  expect(seen.now.remove,'who deletes the row').toEqual(allowed(MAY[rule]));
  expect(seen.now.others,'SELECT, UPDATE and INSERT answer as they did').toEqual(seen.before.others);
  const lost=WHO.filter(w=>seen.before.remove[w]==='1'&&seen.now.remove[w]==='0');
  expect(lost.length,`somebody without the right could delete it before: ${JSON.stringify(seen.before.remove)}`).toBeGreaterThan(0);
  expect(WHO.filter(w=>seen.before.remove[w]==='0'&&seen.now.remove[w]==='1'),'a restrictive rule gives nobody anything').toEqual([]);
 },60_000);
});

describe('§3 rows whose answer depends on more than the company',()=>{
 const removers=(table:string,set:Record<string,string|null>)=>inScratch(table,set,(tx,where)=>answers(tx,`delete from public.${table} where ${where}`));
 it('an approval rule of one leave type goes with the leave type; a company’s default rule does not',async()=>{
  expect(await removers('leave_approval_policy',{leave_type_id:b.annualLeaveTypeId})).toEqual(allowed(MAY.anyAdministrator));
  expect(await removers('leave_approval_policy',{leave_type_id:null})).toEqual(allowed(MAY.companyAdministrator));
 });
 it('an Employee ID template for the whole organisation: any administrator, as for writing it',async()=>{
  expect(await removers('employee_id_config',{company_id:null})).toEqual(allowed(MAY.anyAdministrator));
 });
 it('an employee does not delete a delegate line of their own, which they may write',async()=>{
  expect(await removers('reporting_line',{line_type:'delegate',manager_employment_id:manager.employmentId})).toEqual(allowed(MAY.anyAdministrator));
 });
 it('an administrator never deletes an attendance adjustment of their own',async()=>{
  const self=await login(b.tenantId,subject.personId,'hr_admin',b.companyId).catch(()=>null);
  // One login per person: the subject's own login becomes the administrator instead where the database holds to that.
  const session=self??{...ctx.employee,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  const own=await identityOf(session);
  const removed=await inScratch('attendance_day_adjustment',{},async(tx,where)=>{
   const kept=identity.ownCompany;identity.ownCompany=own;
   try{return await attempt(tx,'ownCompany',`delete from public.attendance_day_adjustment where ${where}`);}finally{identity.ownCompany=kept;}
  });
  expect(removed).toBe('0');
 });
 it('a person nobody employs: any administrator, and nobody else',async()=>{
  const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Nobody’s Employee',primaryEmail:`nobody-${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
  expect(await removers('employee_dependent',{person_id:p.id})).toEqual(allowed(MAY.anyAdministrator));
 });
});

describe('§4 the services',()=>{
 it('a refused delete of an EA amendment is said, and the amendment and its history stay as they were',async()=>{
  const [row]=await owner.db.insert(schema.eaOverride).values({tenantId:b.tenantId,employmentId:subject.employmentId,year:'2025',field:'socso',amount:'12.50',reason:'Fictional'}).returning({id:schema.eaOverride.id});
  // A payroll partner who is also the employee's manager sees the amendment, passes the service's own check, and may not write it.
  const [u]=await owner.db.select({id:schema.appUser.id}).from(schema.appUser).where(eq(schema.appUser.personId,manager.personId));
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,role:'payroll_partner' as 'hr_admin',companyId:b.companyId});
  const both={...ctx.manager,roles:['manager','payroll_partner'],grants:[{role:'manager',companyId:null},{role:'payroll_partner',companyId:b.companyId}]} as SessionContext;
  const input={employmentId:subject.employmentId,year:'2025',field:'socso'};
  const refused=await clearEaOverride(both,input).catch((e:unknown)=>e);
  expect(refused).toBeInstanceOf(EaOverrideError);
  expect((refused as EaOverrideError).code).toBe('forbidden');
  const history=()=>owner.db.$count(schema.domainEvent,and(eq(schema.domainEvent.aggregateId,row.id),eq(schema.domainEvent.eventType,'ea.override.cleared')));
  expect(await owner.db.$count(schema.eaOverride,eq(schema.eaOverride.id,row.id))).toBe(1);
  expect(await history()).toBe(0);
  expect(await clearEaOverride(ctx.ownCompany,input)).toEqual({cleared:true});
  expect(await owner.db.$count(schema.eaOverride,eq(schema.eaOverride.id,row.id))).toBe(0);
  expect(await history()).toBe(1);
 },60_000);

 it('an administrator of one company still deletes an unused leave type that another company has an approval rule for',async()=>{
  const [type]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`FICT_${randomUUID().slice(0,6).toUpperCase()}`,name:'Fictional Unused Leave',paid:true}).returning({id:schema.leaveType.id});
  await owner.db.insert(schema.leaveApprovalPolicy).values([b.companyId,otherCompanyId].map(companyId=>({tenantId:b.tenantId,companyId,leaveTypeId:type.id})));
  await deleteLeaveType(ctx.ownCompany,{id:type.id});
  expect(await owner.db.$count(schema.leaveType,eq(schema.leaveType.id,type.id))).toBe(0);
  expect(await owner.db.$count(schema.leaveApprovalPolicy,eq(schema.leaveApprovalPolicy.leaveTypeId,type.id))).toBe(0);
 },60_000);
});
