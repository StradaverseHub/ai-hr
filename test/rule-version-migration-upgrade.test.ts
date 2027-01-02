/** ADR-0170 step 5a — ordinary journal upgrade over a populated database through this branch's appended
 *  tail (0890 outcome record and mandates, 0891 rule-version labels). Proves: existing leave policy and
 *  approval rows get version 1 without any data change, the version triggers fire after the upgrade, the new
 *  tables arrive with RLS and exactly the intended grants, and a second migrate is a no-op. Hosted only. */
import {randomUUID,createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {eq,sql} from 'drizzle-orm';
import type {PgTable} from 'drizzle-orm/pg-core';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {createDb} from '../db/client';
import * as schema from '../db/schema';
import {setLeaveApprovalPolicy} from '../packs/leave/service';
import {adminCtx,closeAll,owner,resetDb,seedBase} from './harness';
import {copyTenantRowsAtPrefix} from './helpers/prefix-seed';
import {legacyAiSensitive} from './helpers/ai-sensitive-legacy';
import {changedBy10950,minimumAfter10950} from './helpers/leave-minimum-10950';
import {tickedBy11220} from './helpers/leave-replaces-annual-11220';
import {leaveCategoryFor} from '../lib/leave-category';
beforeAll(async()=>{await resetDb();});afterAll(closeAll);

const TAIL=[['0924_teras_outcome_record_mandates','1793330000324'],['0925_teras_rule_version_labels','1793330000325']] as const;
it('applies the Teras tail from 0890/0891 on over populated leave policy and approval rows, versioning them at 1 without changing them',async()=>{
 const sourceUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(sourceUrl.hostname);expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
 const name='ai_hr_teras_upgrade_'+randomUUID().replaceAll('-','');
 const adminUrl=new URL(sourceUrl);adminUrl.pathname='/postgres';const admin=postgres(adminUrl.toString(),{max:1});
 const destinationUrl=new URL(sourceUrl);destinationUrl.pathname='/'+name;
 const preDirectory=mkdtempSync(join(tmpdir(),'aihr-teras-pre0890-'));
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8'));
 // The tail starts at 0890/0891; later appended Teras migrations (0895, 0901, 0905, 0906) are applied with it.
 const start=journal.entries.findIndex((entry:{tag:string})=>entry.tag===TAIL[0][0]);
 const tail=journal.entries.slice(start) as {tag:string;when:number}[];
 expect(start).toBeGreaterThan(0);expect(tail.slice(0,TAIL.length).map(entry=>[entry.tag,String(entry.when)])).toEqual(TAIL);
 const installed=journal.entries.slice(0,start);
 mkdirSync(join(preDirectory,'meta'));writeFileSync(join(preDirectory,'meta','_journal.json'),JSON.stringify({...journal,entries:installed}));
 for(const entry of installed)copyFileSync(join('db/migrations',entry.tag+'.sql'),join(preDirectory,entry.tag+'.sql'));
 let target:ReturnType<typeof createDb>|undefined;
 try{
  await admin.unsafe(`CREATE DATABASE "${name}"`);target=createDb(destinationUrl.toString(),{max:1});
  await migrate(target.db,{migrationsFolder:preDirectory});
  const beforeLedger=await target.db.execute<{hash:string;created_at:string}>(sql`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`);
  expect((await target.db.execute(sql`select to_regclass('public.teras_outcome_record') as relation`))[0]).toMatchObject({relation:null});

  // Populate through the real owners, then copy the graph in FK order with every trigger enabled.
  const b=await seedBase();const ctx=adminCtx(b);
  await setLeaveApprovalPolicy(ctx,{companyId:b.companyId,levels:['direct_manager','hr_admin']});
  await owner.db.insert(schema.leaveApprovalTemplate).values({tenantId:b.tenantId,name:'Fictional upgrade chain',levels:['hr_admin'],isTenantDefault:true});
  const tables:PgTable[]=[schema.tenant,schema.company,schema.department,schema.person,schema.appUser,schema.roleAssignment,schema.leaveType,schema.leaveApprovalTemplate,schema.leaveApprovalPolicy];
  for(const table of tables){
   if(table===schema.company){
    const [company]=await owner.db.select({name:schema.company.legalName}).from(schema.company).where(eq(schema.company.id,b.companyId));
    await target.client`insert into public.company(id,tenant_id,legal_name) values(${b.companyId},${b.tenantId},${company.name})`;
    continue;
   }
   // Prefix-era seed: only the columns these tables have before 0924. The combined release's pending A2C
   // year-cycle job (5036, leave_type) and staged-import marker (5010, person) postdate it and must be null here.
   await copyTenantRowsAtPrefix(owner,target,table,b.tenantId);
  }
  const snapshot=async()=>{const out:Record<string,unknown>={};
   for(const table of ['leave_type','leave_approval_policy','leave_approval_template'])out[table]=await target!.client.unsafe(`select to_jsonb(t)-'rule_version' as value from public.${table} t order by id`);
   return out;};
  const old=await snapshot();expect((old.leave_type as unknown[]).length).toBeGreaterThan(0);expect(old.leave_approval_policy as unknown[]).toHaveLength(1);

  await migrate(target.db,{migrationsFolder:'db/migrations'});
  // 5036 appends one nullable column to leave_type, the pending A2C year-cycle job. It must be present and null on
  // every retained type, and only then is the row compared without it; any other change still fails. 9500 (AI-native
  // S6b) appends the AI sensitivity mark, derived from the type's names: it must be present and equal that derivation.
  // 9600 (2e1666ba Part 3) appends three nullable Event / Lifetime Quota columns: present and null on every retained type.
  // 10030 (030d6d8d) appends the leave type category, placed by the one rule from the type's role and name: it must be
  // present and equal that rule, and placing it moves no rule version (checked below).
  // 10170 (0a9934e0 stage 1) appends leave_type.min_days_per_application, and 10950 (54667f1a) gives each type the minimum that
  // stands for its durations: present and exactly that on every retained type, moving its rule version once (checked below).
  // 10370 (a32e894e Stages 2-3) appends the carry switch (its first leave year, who confirmed it and when) and the
  // unpaid-leave pay item: present and null on every retained type, so each keeps its own carry forward and payslip line.
  // 10670 (b3a88b4c) appends the Follow Replacement Credit switch: present and off on every retained type.
  // 10850 (c3d7050f) appends the full day for a half-day shift: present and off on every retained type.
  // 10820 (d5444f97) appends the three pay items for leave when an employee resigns: present and null on every retained type.
  // 10880 (ba72bef2) appends the leave type's own approval workflow: present and null (none chosen) on every retained type.
  // 10910 (ea12f4c1) appends the Entitlement Type: present and Balance-Based on every retained type (none is unpaid with
  // unpaid leave allowed, the only ones it marks).
  // 10930 (df384f3d) appends reason_shown: present and true (the Reason field stays) on every retained type.
  // 10940 (54667f1a) appends when HR last changed how the days arrive: present and null (no change recorded) on every one.
  // 11220 (a57a182b) appends the tick "Replace approved Annual Leave on the same dates": present on every retained type, and on for
  // the sick, hospitalization and maternity ones, whose rule version moves once (checked below).
  const EVENT_QUOTA_COLUMNS=['event_days_per_event','event_max_events','event_max_total_days'] as const;
  const APPROVAL_WORKFLOW_COLUMNS=['approval_template_id'] as const;
  const EARNING_COLUMNS=['earning_changed_at'] as const;
  const TABLE_CARRY_COLUMNS=['unpaid_pay_item_id','carry_by_table_from_year','carry_by_table_confirmed_at','carry_by_table_confirmed_by'] as const;
  const RESIGNATION_COLUMNS=['encashment_pay_item_id','overtaken_pay_item_id','negative_pay_item_id'] as const;
  const withoutPendingYearCycle=(out:Record<string,unknown>)=>({...out,leave_type:(out.leave_type as {value:Record<string,unknown>}[]).map(({value})=>{
   expect(Object.hasOwn(value,'pending_year_cycle_job_id'),'leave_type.pending_year_cycle_job_id added by the tail').toBe(true);
   expect(value.pending_year_cycle_job_id,'leave_type.pending_year_cycle_job_id').toBeNull();
   expect(Object.hasOwn(value,'ai_sensitive'),'leave_type.ai_sensitive added by the tail').toBe(true);
   expect(value.ai_sensitive,'leave_type.ai_sensitive derived from '+JSON.stringify(value.name)).toBe(legacyAiSensitive('leave_type',value));
   for(const column of [...EVENT_QUOTA_COLUMNS,...TABLE_CARRY_COLUMNS,...RESIGNATION_COLUMNS,...APPROVAL_WORKFLOW_COLUMNS,...EARNING_COLUMNS]){
    expect(Object.hasOwn(value,column),'leave_type.'+column+' added by the tail').toBe(true);
    expect(value[column],'leave_type.'+column).toBeNull();
   }
   expect(Object.hasOwn(value,'min_days_per_application'),'leave_type.min_days_per_application added by the tail').toBe(true);
   expect(value.min_days_per_application,'leave_type.min_days_per_application from '+JSON.stringify(value.durations)).toBe(minimumAfter10950({...value,min_days_per_application:null}));
   expect(value.follow_replacement_credit,'leave_type.follow_replacement_credit added by the tail, off').toBe(false);
   expect(value.half_shift_full_deduction,'leave_type.half_shift_full_deduction added by the tail, off').toBe(false);
   expect(value.entitlement_type,'leave_type.entitlement_type added by the tail, Balance-Based').toBe('balance');
   expect(value.reason_shown,'leave_type.reason_shown added by the tail, shown').toBe(true);
   expect(value.replaces_annual_leave,'leave_type.replaces_annual_leave from '+JSON.stringify([value.role,value.code])).toBe(tickedBy11220(value));
   expect(Object.hasOwn(value,'category'),'leave_type.category added by the tail').toBe(true);
   expect(value.category,'leave_type.category placed from '+JSON.stringify([value.role,value.name])).toBe(leaveCategoryFor({role:value.role as string|null,name:value.name as string}));
   const original={...value};delete original.min_days_per_application;delete original.pending_year_cycle_job_id;delete original.ai_sensitive;delete original.category;delete original.follow_replacement_credit;delete original.half_shift_full_deduction;delete original.entitlement_type;delete original.reason_shown;delete original.replaces_annual_leave;
   for(const column of [...EVENT_QUOTA_COLUMNS,...TABLE_CARRY_COLUMNS,...RESIGNATION_COLUMNS,...APPROVAL_WORKFLOW_COLUMNS,...EARNING_COLUMNS])delete original[column];
   return {value:original};
  })});
  // 8970 (d2736b4c) appends leave_approval_template.cc, NOT NULL default '[]': present and empty on every retained
  // template, and only then compared without it. 11060 (86f2a191) appends the place in the ordered list of workflows: this account
  // has an active assignment, so it is not converted by the migration, and its template has no code, place, company or condition.
  const withoutTemplateCc=(out:Record<string,unknown>)=>({...out,leave_approval_template:(out.leave_approval_template as {value:Record<string,unknown>}[]).map(({value})=>{
   expect(Object.hasOwn(value,'cc'),'leave_approval_template.cc added by the tail').toBe(true);
   expect(value.cc,'leave_approval_template.cc').toEqual([]);
   expect({code:value.code,priority:value.priority,all_companies:value.all_companies,eligibility:value.eligibility},'leave_approval_template columns of 11060')
    .toEqual({code:null,priority:null,all_companies:false,eligibility:{}});
   const original={...value};for(const column of ['cc','code','priority','all_companies','eligibility'])delete original[column];return {value:original};
  })});
  // 10020 (2e1666ba rev 4) gives a leave type with no cycle of its own (year_cycle_override NULL) the one cycle every
  // company of its tenant uses: c2c for calendar, a2a for anniversary; a tenant with mixed cycles or no company keeps NULL.
  // The expected cycle is derived here from the company rows (10020's input, which it never writes); each backfilled row
  // must hold exactly that before it is compared with its original value, and the rule-version trigger (0925/9500) moves
  // its rule_version once (checked below). Any other change still fails.
  const companyCycles=new Map<string,Set<string>>();
  for(const row of (await target.client.unsafe(`select tenant_id::text as tenant_id,leave_cycle from public.company`)) as unknown as {tenant_id:string;leave_cycle:string}[])
   companyCycles.set(row.tenant_id,(companyCycles.get(row.tenant_id)??new Set<string>()).add(row.leave_cycle));
  const cycleFromCompanies=(tenantId:string)=>{const one=companyCycles.get(tenantId);if(one?.size!==1)return null;const [cycle]=[...one];return cycle==='calendar'?'c2c':cycle==='anniversary'?'a2a':null;};
  const oldTypes=new Map((old.leave_type as {value:Record<string,unknown>}[]).map(({value})=>[String(value.id),value] as const));
  const backfilled=new Set<string>();
  const withoutCycleBackfill=(out:Record<string,unknown>)=>({...out,leave_type:(out.leave_type as {value:Record<string,unknown>}[]).map(({value})=>{
   const before=oldTypes.get(String(value.id));
   const expected=before&&Object.hasOwn(before,'year_cycle_override')&&before.year_cycle_override===null?cycleFromCompanies(String(value.tenant_id)):null;
   if(expected===null)return {value};
   expect(value.year_cycle_override,'leave_type.year_cycle_override backfilled by 10020 for '+JSON.stringify(value.name)).toBe(expected);
   backfilled.add(String(value.id));
   return {value:{...value,year_cycle_override:null}};
  })});
  expect(withoutCycleBackfill(withoutTemplateCc(withoutPendingYearCycle(await snapshot())))).toEqual(old);
  expect(backfilled.size,'10020 backfilled the populated leave types of a one-cycle tenant').toBeGreaterThan(0);
  const afterLedger=await target.db.execute<{hash:string;created_at:string}>(sql`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`);
  expect(afterLedger.slice(0,installed.length)).toEqual(beforeLedger);
  expect(afterLedger.slice(installed.length)).toEqual(tail.map(({tag,when})=>({hash:createHash('sha256').update(readFileSync(`db/migrations/${tag}.sql`)).digest('hex'),created_at:String(when)})));
  // Versioned at 1 by the tail; a leave type 10020 backfilled moved once more, and one 10950 gave a minimum once more again,
  // and one 11220 ticked once more (each its documented trigger effect).
  const typeVersions=Object.fromEntries(((await target.client.unsafe(`select id::text as id,rule_version from public.leave_type`)) as unknown as {id:string;rule_version:number}[]).map(row=>[row.id,row.rule_version]));
  expect(typeVersions).toEqual(Object.fromEntries([...oldTypes.keys()].map(id=>[id,1+(backfilled.has(id)?1:0)+(changedBy10950(oldTypes.get(id)!)?1:0)+(tickedBy11220(oldTypes.get(id)!)?1:0)])));
  for(const table of ['leave_approval_policy','leave_approval_template']){
   expect(await target.client.unsafe(`select distinct rule_version from public.${table}`)).toEqual([{rule_version:1}]);
  }
  await target.client.unsafe(`update public.leave_approval_policy set levels='["hr_admin"]'::jsonb`);
  expect(await target.client.unsafe(`select rule_version from public.leave_approval_policy`)).toEqual([{rule_version:2}]);
  const grants=await target.client.unsafe(`select c.relname as table,c.relrowsecurity as rls,
    has_table_privilege('ai_hr_app',c.oid,'SELECT') as s,has_table_privilege('ai_hr_app',c.oid,'INSERT') as i,
    has_table_privilege('ai_hr_app',c.oid,'UPDATE') as u,has_table_privilege('ai_hr_app',c.oid,'DELETE') as d,has_table_privilege('ai_hr_app',c.oid,'TRUNCATE') as t
   from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname like 'teras\\_%' order by c.relname`);
  expect(grants).toEqual([
   // 2000 (AI Centre stored chats, first allocated as 0952): own chats are deleted, never updated except the turn counter (a column grant, so
   // no table-wide UPDATE); turns are append-only; the setting is never deleted.
   // 2007 (AI v2 Phase 2 P2-4, first allocated as 0966): REVOKE ALL, then GRANT SELECT, INSERT; versions are append-only (its trigger refuses UPDATE).
   {table:'teras_capacity_baseline',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_chat',rls:true,s:true,i:true,u:false,d:true,t:false},
   {table:'teras_chat_retention',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_chat_turn',rls:true,s:true,i:true,u:false,d:false,t:false},
   // 2011 (AI v2 Phase 2 hardening, payroll loops): REVOKE ALL, then GRANT SELECT, INSERT on the Pre-salary loop's cut-off reminder ledger,
   // append-only (its insert appends the reminder event through a SECURITY DEFINER trigger).
   {table:'teras_cut_off_reminder',rls:true,s:true,i:true,u:false,d:false,t:false},
   // 2010 (AI v2 Phase 2 P2-6, learning loops, first allocated as 0972): REVOKE ALL, then GRANT SELECT, INSERT on the append-only signals, reviews,
   // gap occurrences, the asker's counted-turn notes and statuses; SELECT, INSERT, UPDATE on eval candidates (versioned in
   // place, a trigger guards every change and refuses DELETE). AI v2 Phase 2 hardening: no gap example table.
   {table:'teras_eval_candidate',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_gap_occurrence',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_gap_status',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_gap_turn',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_learning_signal',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_learning_signal_review',rls:true,s:true,i:true,u:false,d:false,t:false},
   // 2004 (AI v2 Phase 2 P2-1, first allocated as 0963): REVOKE ALL, then GRANT SELECT, INSERT, UPDATE on the level and the action ledger (an
   // action moves applying -> applied or not applied; a level is changed in place, versioned) and GRANT SELECT, INSERT on
   // the level history, the undo record and the sample review, all append-only.
   // 2002 (AI v2 loops at the Prepare level, first allocated as 0960): REVOKE ALL, then exactly GRANT SELECT, INSERT, UPDATE on the case and the
   // per-company pause (the agent never deletes a case; a pause is resumed by an update, never deleted) and GRANT
   // SELECT, INSERT on the run, the loop's append-only outcome record (its trigger refuses UPDATE and DELETE too).
   {table:'teras_loop_action',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_loop_action_undo',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_loop_case',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_loop_level',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_loop_level_change',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_loop_pause',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_loop_run',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_loop_sample_review',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_mandate',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_mandate_control',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_mandate_job_type_enablement',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_outcome_followup',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_outcome_record',rls:true,s:true,i:true,u:false,d:false,t:false},
   // 2005 (AI v2 Phase 2 P2-2a, first allocated as 0964): REVOKE ALL, then GRANT SELECT, INSERT on the settings, the threshold decisions and the
   // swing dispositions, each append-only.
   {table:'teras_payroll_loop_setting',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_payroll_swing_disposition',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_payroll_threshold_decision',rls:true,s:true,i:true,u:false,d:false,t:false},
   // 2009 (AI v2 Phase 2 P2-5, the Living Handbook, first allocated as 0971): REVOKE ALL, then GRANT SELECT, INSERT; UPDATE on the version only (a draft
   // is edited, then sent, approved or returned), DELETE on the scope only (a draft's companies). Everything else append-only,
   // including the Phase 2 hardening's contribution record and text-only marks.
   {table:'teras_policy_application',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_approval',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_contribution',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_document',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_drift_finding',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_scope',rls:true,s:true,i:true,u:false,d:true,t:false},
   {table:'teras_policy_text_only',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_value',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_value_confirmation',rls:true,s:true,i:true,u:false,d:false,t:false},
   {table:'teras_policy_version',rls:true,s:true,i:true,u:true,d:false,t:false},
   {table:'teras_task_memory',rls:true,s:true,i:true,u:true,d:true,t:false},
   // 0895: the registry's worker switches (GRANT SELECT, INSERT, UPDATE).
   {table:'teras_worker_control',rls:true,s:true,i:true,u:true,d:false,t:false},
  ]);
  await migrate(target.db,{migrationsFolder:'db/migrations'});
  expect(await target.db.execute(sql`select hash,created_at::text from drizzle.__drizzle_migrations order by created_at,id`)).toEqual(afterLedger);
 }finally{
  if(target)await target.client.end();await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();rmSync(preDirectory,{recursive:true,force:true});
 }
},180000);
