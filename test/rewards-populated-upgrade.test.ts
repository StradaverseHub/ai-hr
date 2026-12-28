import {migrateApprovedUpgrade,retainedUpgradeSnapshot} from './helpers/approved-upgrade';
import {rehearseRewardsCreatorOwnerUpgrade} from './helpers/rewards-creator-owner-upgrade';
/** Ordinary journal upgrade of existing Rewards/letter rows on a disposable CI database.
 * No draft installer, disabled trigger, manufactured migration receipt or production database. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {createDb} from '../db/client';
import {defaultPolicy} from '../packs/rewards/model';
import {expectedMigrationLedger,validateMigrationLedgerRows} from '../.github/ci/staging-migration-ledger.mjs';

it('preserves populated Rewards history, seats, shared policies and both notification audiences through the journal upgrade',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8'));
 const start=journal.entries.findIndex((entry:{tag:string})=>entry.tag==='0679_email_templates_r2');
 expect(start).toBeGreaterThan(0);
 expect(journal.entries.slice(start).map((entry:{tag:string})=>entry.tag)).toContain('0681_rewards_approval_participation');
 const name='ai_hr_rewards_upgrade_'+randomUUID().replaceAll('-',''),directory=mkdtempSync(join(tmpdir(),'aihr-rewards-upgrade-'));
 const ownerUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(ownerUrl.hostname);expect(ownerUrl.username).not.toBe('ai_hr_app');
 ownerUrl.pathname='/postgres';const admin=postgres(ownerUrl.toString(),{max:1,onnotice:()=>{}});let created=false;
 ownerUrl.pathname='/'+name;const storage=createDb(ownerUrl.toString(),{max:1});
 const ids=Object.fromEntries(['tenant','company','department','bu','requester','checker','employeeUser','requesterPerson','checkerPerson','employeePerson','employment','cycle','unit','grMember','buMember','decision','audit','employmentNotice','letterNotice','letterPolicy','template','templateVersion','batch','letter','letterEvent','letterJob'].map(key=>[key,randomUUID()]));
 const legacyMemberColumns='id,tenant_id,unit_id,user_id,role,created_at';
 const ledger=()=>storage.client`select m.id::text as id,m.hash,m.created_at::text as created_at
  from drizzle.__drizzle_migrations m order by m.id`;
 // The disposable database replays the source bytes of the two archived staging migrations.
 const expectedLedger=expectedMigrationLedger(process.cwd()).map(({tag,created_at,hash,sourceSha256}:{tag:string;created_at:string;hash:string;sourceSha256?:string})=>({
  tag,created_at,hash:sourceSha256??hash,
 }));
 async function actor(tx:Pick<typeof storage.client,'unsafe'>,user:string,role:string,appRole=false){
  await tx.unsafe("select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),set_config('app.grants',$4,true),set_config('app.agent_principal_id','',true)",[ids.tenant,user,role,JSON.stringify([{role,companyId:null}])]);
  if(appRole)await tx.unsafe('SET LOCAL ROLE ai_hr_app');
 }
 async function unchangedRows(){
  return {
   // 8130 (e87723c4) adds the nullable reward_unit.merit_version_id: present and NULL on every review created before it.
   units:(await storage.client`select * from reward_unit where tenant_id=${ids.tenant} order by id`).map(({uploaded_award_digest,merit_version_id,...legacy})=>{
    if(uploaded_award_digest!==undefined)expect(uploaded_award_digest).toBeNull();
    if(merit_version_id!==undefined)expect(merit_version_id).toBeNull();
    return legacy;
   }),
   members:await storage.client.unsafe(`select ${legacyMemberColumns} from reward_member where tenant_id=$1 order by id`,[ids.tenant]),
   // 7990 (606b13aa) adds the nullable reward_decision.role_summary_confirmed: present and NULL on every existing row
   // (scale rule 10), then compared on the columns the rows had before.
   decisions:(await storage.client`select * from reward_decision where tenant_id=${ids.tenant} order by id`).map(row=>{
    if('role_summary_confirmed' in row){expect(row.role_summary_confirmed).toBeNull();const {role_summary_confirmed:_,...rest}=row;return rest;}
    return row;}),
   audit:await storage.client`select * from domain_event where tenant_id=${ids.tenant} order by sequence`,
   groups:await storage.client`select * from reward_policy_group where tenant_id=${ids.tenant} order by id`,
   versions:await storage.client`select * from reward_policy_group_version where tenant_id=${ids.tenant} order by revision`,
   targets:await storage.client`select * from reward_policy_group_target where tenant_id=${ids.tenant} order by version_id,company_id,business_unit_id`,
   notifications:await storage.client`select * from notification where tenant_id=${ids.tenant} order by id`,
   letterJobs:await storage.client`select * from letter_job where tenant_id=${ids.tenant} order by id`,
   letters:await storage.client`select * from letter_record where tenant_id=${ids.tenant} order by id`,
  };
 }
 try{
  await admin.unsafe(`CREATE DATABASE "${name}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,start))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,start)}));
  await migrate(storage.db,{migrationsFolder:directory});
  const baselineLedger=await ledger();
  validateMigrationLedgerRows(expectedLedger.slice(0,start),baselineLedger);
  const [clock]=await storage.client`select (now() at time zone 'Asia/Kuala_Lumpur')::date::text as day`;
  const day=clock.day as string,year=Number(day.slice(0,4)),policy=defaultPolicy(year);
  // Owner seeds a valid historical installation; every existing link/transition trigger remains active.
  await storage.client.begin(async tx=>{
   await tx`insert into tenant(id,workos_org_id,name) values(${ids.tenant},${randomUUID()},'Fictional populated Rewards tenant')`;
   await tx`insert into company(id,tenant_id,legal_name) values(${ids.company},${ids.tenant},'Fictional legacy company')`;
   await tx`insert into department(id,tenant_id,company_id,name) values(${ids.department},${ids.tenant},${ids.company},'Fictional legacy department')`;
   await tx`insert into business_unit(id,tenant_id,company_id,code,name) values(${ids.bu},${ids.tenant},${ids.company},'UPGRADE','Fictional legacy BU')`;
   for(const [user,person,role,label] of [[ids.requester,ids.requesterPerson,'super_admin','Requester'],[ids.checker,ids.checkerPerson,'hr_admin','Checker'],[ids.employeeUser,ids.employeePerson,'employee','BU reviewer']]){
    await tx`insert into person(id,tenant_id,full_name,primary_email) values(${person},${ids.tenant},${'Fictional '+label},${randomUUID()+'@upgrade.test'})`;
    await tx`insert into app_user(id,tenant_id,person_id,workos_user_id) values(${user},${ids.tenant},${person},${randomUUID()})`;
    await tx`insert into role_assignment(tenant_id,app_user_id,role) values(${ids.tenant},${user},${role})`;
   }
   await actor(tx,ids.requester,'super_admin');
   await tx`insert into employment(id,tenant_id,person_id,company_id,hired_on) values(${ids.employment},${ids.tenant},${ids.employeePerson},${ids.company},${`${year-1}-01-01`})`;
   // 0331 removed assignment.status; lifecycle status is derived, as in the canonical hire writer.
   await tx`insert into assignment(tenant_id,employment_id,department_id,business_unit_id,employment_type,valid_from) values(${ids.tenant},${ids.employment},${ids.department},${ids.bu},'full_time',${`${year-1}-01-01`})`;
   const [shared]=await tx`select app.reward_policy_group_commit(NULL,0,'Fictional legacy shared policy',${JSON.stringify(policy)}::jsonb,${JSON.stringify([{companyId:ids.company,businessUnitId:ids.bu}])}::jsonb) as version`;
   await tx`insert into reward_cycle(id,tenant_id,name,year,created_by) values(${ids.cycle},${ids.tenant},'Fictional legacy cycle',${year},${ids.requester})`;
   await tx`insert into reward_unit(id,tenant_id,cycle_id,company_id,business_unit_id,created_by,policy,snapshot_date,status,revision,policy_group_version_id) values(${ids.unit},${ids.tenant},${ids.cycle},${ids.company},${ids.bu},${ids.requester},${JSON.stringify(policy)}::jsonb,${day},'draft',2,${shared.version.versionId})`;
   await tx`insert into reward_member(id,tenant_id,unit_id,user_id,role) values(${ids.grMember},${ids.tenant},${ids.unit},${ids.checker},'gr'),(${ids.buMember},${ids.tenant},${ids.unit},${ids.employeeUser},'bu')`;
   await tx`insert into reward_decision(id,tenant_id,unit_id,actor_id,revision,action,from_stage,to_stage,reason,digest) values(${ids.decision},${ids.tenant},${ids.unit},${ids.checker},1,'return','bg','draft','Fictional earlier revision returned','fictional-legacy-digest')`;
   await tx`insert into domain_event(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload) values(${ids.audit},${ids.tenant},'reward-unit',${ids.unit},'reward-unit.returned','user',${ids.requester},'{"fixture":"legacy audit retained"}'::jsonb)`;
   await tx`insert into notification(id,tenant_id,recipient_employment_id,kind,title,body,link_path,severity,source_event_id) values(${ids.employmentNotice},${ids.tenant},${ids.employment},'rewards.review','Fictional legacy review notice','A review is waiting.',${'/rewards/'+ids.unit+'?view=approvals'},'info',${ids.audit})`;
   // Minimal valid letter chain, including an independent template approval and exact guarded notice.
   const letterPolicy={version:1,stages:[{key:'signatory',label:'Signatory',userIds:[ids.checker],allowDelegation:false}],signatoryUserId:ids.checker,signingMode:'authenticated',signatureAssetId:null,letterheadAssetId:null,referenceFormat:'HR/{YYYY}/{SEQ:6}',retentionDays:365,sensitiveLinkMinutes:15,acknowledgement:'none',approvalDueHours:48,acknowledgementDueDays:7,reminderHours:24,escalationUserId:null,portalNotifications:true,emailNotifications:false};
   await tx`insert into letter_policy_version(id,tenant_id,company_id,category,ordinal,enabled,policy,created_by) values(${ids.letterPolicy},${ids.tenant},${ids.company},'confirmation',1,true,${JSON.stringify(letterPolicy)}::jsonb,${ids.requester})`;
   await tx`insert into letter_template(id,tenant_id,company_id,code,created_by) values(${ids.template},${ids.tenant},${ids.company},'UPGRADE',${ids.requester})`;
   await tx`insert into letter_template_version(id,tenant_id,company_id,template_id,ordinal,name,category,document,effective_from,created_by) values(${ids.templateVersion},${ids.tenant},${ids.company},${ids.template},1,'Fictional upgrade letter','confirmation',${JSON.stringify({version:1,language:'en',blocks:[{type:'paragraph',content:[{type:'text',text:'Fictional legacy letter.'}]}]})}::jsonb,${day},${ids.requester})`;
   await tx`update letter_template_version set status='submitted' where id=${ids.templateVersion}`;
   await actor(tx,ids.checker,'hr_admin');await tx`update letter_template_version set status='approved' where id=${ids.templateVersion}`;
   await actor(tx,ids.requester,'super_admin');
   await tx`insert into letter_generation_batch(id,tenant_id,company_id,template_version_id,policy_version_id,selection,input_hash,created_by,operation_key) values(${ids.batch},${ids.tenant},${ids.company},${ids.templateVersion},${ids.letterPolicy},${JSON.stringify({employmentIds:[ids.employment]})}::jsonb,${'a'.repeat(64)},${ids.requester},${randomUUID()})`;
   await tx`insert into letter_record(id,tenant_id,company_id,employment_id,batch_id,reference,created_by,confidential,retain_until) values(${ids.letter},${ids.tenant},${ids.company},${ids.employment},${ids.batch},'FICTIONAL-UPGRADE-1',${ids.requester},false,${`${year+1}-12-31`})`;
   await tx`insert into domain_event(id,tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload) values(${ids.letterEvent},${ids.tenant},'letter',${ids.letter},'letter.draft.batch-created','user',${ids.requester},${JSON.stringify({batchId:ids.batch,count:1})}::jsonb)`;
   await tx`insert into letter_job(id,tenant_id,company_id,letter_id,kind,recipient_user_id,source_event_id,dedupe_key,payload,due_at) values(${ids.letterJob},${ids.tenant},${ids.company},${ids.letter},'notification',${ids.requester},${ids.letterEvent},${ids.batch+':created:'+ids.requester},${JSON.stringify({purpose:'draftCreated',batchId:ids.batch,portal:true,email:false})}::jsonb,now())`;
   await tx`insert into notification(id,tenant_id,recipient_user_id,company_id,letter_job_id,kind,title,body,link_path,severity,source_event_id) values(${ids.letterNotice},${ids.tenant},${ids.requester},${ids.company},${ids.letterJob},'letter.created','letters.notifications.created','letters.notifications.body',${'/letters/generate/'+ids.batch},'info',${ids.letterEvent})`;
  });
  const before=await unchangedRows();expect(before.units).toHaveLength(1);expect(before.members).toHaveLength(2);expect(before.decisions).toHaveLength(1);expect(before.audit.length).toBeGreaterThan(1);expect(before.groups).toHaveLength(1);expect(before.versions).toHaveLength(1);expect(before.targets).toHaveLength(1);expect(before.notifications).toHaveLength(2);expect(before.letterJobs).toHaveLength(1);expect(before.letters).toHaveLength(1);
  const [migrationClock]=await storage.client`select (now() at time zone 'Asia/Kuala_Lumpur')::date::text as day`;
  // The focused runner provisions the literal restricted owner and a job-owned trust cluster.
  // Other test contexts retain the original whole-source populated upgrade course.
  const ownerShapedRehearsal=process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_WORKFLOW==='alpha-focused-checks';
  const approvedUpgrade=await (async()=>{
   if(!ownerShapedRehearsal)return migrateApprovedUpgrade(storage);
   expect(ownerUrl).toMatchObject({hostname:'127.0.0.1',port:'5433',username:'postgres',password:'',search:'',hash:''});
   const beforeCreator=journal.entries.findIndex((entry:{tag:string})=>entry.tag==='4100_rewards_review_creator_independence');
   expect(beforeCreator).toBe(721);
   for(const entry of journal.entries.slice(start,beforeCreator))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
   writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,beforeCreator)}));
   const witness=await migrateApprovedUpgrade(storage,directory);
   const beforeCreatorRows=await unchangedRows();
   const migrationUrl=new URL(ownerUrl);migrationUrl.username='ai_hr_owner';
   const restricted=postgres(migrationUrl.toString(),{max:1,connect_timeout:3,onnotice:()=>{}});
   const observer=postgres(ownerUrl.toString(),{max:1,connect_timeout:3,onnotice:()=>{}});
   try{await rehearseRewardsCreatorOwnerUpgrade(storage.client,restricted,observer,directory);}
   finally{await Promise.all([restricted.end({timeout:3}),observer.end({timeout:3})]);}
   expect(await unchangedRows()).toEqual(beforeCreatorRows);
   await migrate(storage.db,{migrationsFolder:'db/migrations'});
   return witness;
  })();
  const completeLedger=await ledger();
  validateMigrationLedgerRows(expectedLedger,completeLedger);
  expect(completeLedger.slice(0,start)).toEqual(baselineLedger);
  expect(await storage.client`select uploaded_award_digest from reward_unit where id=${ids.unit}`).toEqual([{uploaded_award_digest:null}]);
  // 10800 (55958aa0) records one system event for this customer when its active System or HR Administrators role received
  // the API Builder permissions. In the owner-shaped course it runs in the whole-source migrate above, after the witness
  // was taken, so the event is validated here and then set aside; nothing else in the audit may change.
  const [{holders}]=await storage.client`select count(*)::int as holders from access_group where tenant_id=${ids.tenant} and legacy_key in ('system_administrator','hr_admin') and retired_at is null`;
  const retainedNow=async()=>{
   const rows=await unchangedRows();
   const granted=rows.audit.filter(row=>row.event_type==='access-configuration.api-builder-administrators-granted');
   expect(granted).toHaveLength(holders>0?1:0);
   for(const row of granted)expect(row).toMatchObject({aggregate_type:'access-configuration',aggregate_id:ids.tenant,actor_type:'system',actor_id:null,payload:expect.objectContaining({migration:'10800_api_builder_administrator_access'})});
   return retainedUpgradeSnapshot({...rows,audit:rows.audit.filter(row=>!granted.includes(row))},approvedUpgrade);
  };
  expect(await retainedNow()).toEqual(retainedUpgradeSnapshot(before!));
  const seats=await storage.client`select id,valid_from::text,valid_to,covers_user_id,restored_reason,restored_fingerprint from reward_member where unit_id=${ids.unit} order by id`;
  expect(seats.map(row=>row.id).sort()).toEqual([ids.grMember,ids.buMember].sort());
  for(const seat of seats)expect(seat).toMatchObject({valid_from:migrationClock.day,valid_to:null,covers_user_id:null,restored_reason:null,restored_fingerprint:null});
  for(const [user,role,member,expected] of [[ids.checker,'hr_admin',ids.grMember,'gr'],[ids.employeeUser,'employee',ids.buMember,'bu']])await storage.client.begin(async tx=>{
   await actor(tx,user,role,true);const [proof]=await tx`select current_user as db_role,app.reward_member_eligible(${member}::uuid) as eligible,array(select app.reward_roles(${ids.unit}::uuid)) as roles`;
   expect(proof).toMatchObject({db_role:'ai_hr_app',eligible:true,roles:[expected]});
  });
  for(const [user,role,notice] of [[ids.employeeUser,'employee',ids.employmentNotice],[ids.requester,'super_admin',ids.letterNotice]])await storage.client.begin(async tx=>{
   await actor(tx,user,role,true);const rows=await tx`select id from notification where id=${notice}`;expect(rows.map(row=>row.id)).toEqual([notice]);
  });
  // The old review has no current-transaction bootstrap receipt: even a real administrator must request a change.
  await expect(storage.client.begin(async tx=>{await actor(tx,ids.requester,'super_admin',true);await tx`insert into reward_member(tenant_id,unit_id,user_id,role) values(${ids.tenant},${ids.unit},${ids.checker},'gr')`;})).rejects.toMatchObject({code:'42501'});
  expect(await retainedNow()).toEqual(retainedUpgradeSnapshot(before!));
  const changes=[{unitId:ids.unit,revision:2,before:null,after:{userId:ids.employeeUser,role:'pbp'}}];
  // Board 6b85f06a (9010): Security Center roles give no Rewards access. The system administrator is listed once for Group
  // Rewards to keep or revoke (no access meanwhile) and cannot request a change; nothing is written.
  await expect(storage.client.begin(async tx=>{await actor(tx,ids.requester,'super_admin',true);await tx`select app.reward_access_request_create(${JSON.stringify(changes)}::jsonb,'Fictional upgrade follow-up reviewed')`;})).rejects.toMatchObject({message:'access request scope'});
  expect(await storage.client`select source_role,state from reward_access_carryover where tenant_id=${ids.tenant} and user_id=${ids.requester}`).toEqual([{source_role:'super_admin',state:'pending'}]);
  expect(await storage.client`select id from reward_access_request where tenant_id=${ids.tenant}`).toHaveLength(0);
  expect(await storage.client`select id from reward_member where unit_id=${ids.unit} and role='pbp'`).toHaveLength(0);
  // The retained Group Rewards seat holder manages this review's access and is exempt (approved plan: no second-person
  // approval), so the same change applies at once under their name.
  const requestId=await storage.client.begin(async tx=>{await actor(tx,ids.checker,'hr_admin',true);const [row]=await tx`select app.reward_access_request_create(${JSON.stringify(changes)}::jsonb,'Fictional upgrade follow-up reviewed') as id`;return row.id as string;});
  const [applied]=await storage.client`select status,requested_by,request_reason from reward_access_request where id=${requestId}`;expect(applied).toMatchObject({status:'applied_no_second_approval',requested_by:ids.checker,request_reason:'Fictional upgrade follow-up reviewed'});
  const [added]=await storage.client`select user_id,role from reward_member where unit_id=${ids.unit} and role='pbp'`;expect(added).toMatchObject({user_id:ids.employeeUser,role:'pbp'});
  expect((await unchangedRows()).decisions).toEqual(before.decisions);
  expect(await storage.client`select * from notification where tenant_id=${ids.tenant} order by id`).toEqual(before.notifications);
  const terminal=await unchangedRows();
  await migrate(storage.db,{migrationsFolder:'db/migrations'});
  expect(await ledger()).toEqual(completeLedger);expect(await unchangedRows()).toEqual(terminal);
  expect(await storage.client`select * from notification where tenant_id=${ids.tenant} order by id`).toEqual(before.notifications);
 }finally{
  await storage.client.end();if(created)await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();rmSync(directory,{recursive:true,force:true});
 }
},180_000);
