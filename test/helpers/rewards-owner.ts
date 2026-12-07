/** Board 6b85f06a (migration 8610): Security Center roles (role_assignment hr_admin / super_admin) give no Rewards access.
 * A fixture that needs a Rewards administrator gives the login a Rewards grant, exactly as Access › Users does:
 * a whole-group reward_group_role_grant (HR Admin (Rewards) by default: the rights the Security Center group administrator
 * used to have in Rewards). The grant holder must be a current employee (app.reward_group_person_eligible), so a login
 * without a person is first linked to a fictional person, and a person without a current employment is given one in an
 * archived fictional office company (so no review population, company list or headcount changes). All data is fictional. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {owner,type Base} from '../harness';

export type RewardsWholeGroupRole='hr_admin'|'gr'|'ctro'|'ec';
type Tenant=Pick<Base,'tenantId'>&{adminUserId?:string};

/** Give `userId` (default: the seeded administrator) a current whole-group Rewards grant for each role. Returns the
 *  login's person id. Idempotent. */
export async function grantRewardsWholeGroup(b:Tenant,roles:readonly RewardsWholeGroupRole[]=['hr_admin'],userId:string|undefined=b.adminUserId):Promise<string>{
 if(!userId)throw new Error('grantRewardsWholeGroup: no login');
 const [login]=await owner.db.execute<{person_id:string|null}>(sql`select person_id from app_user where id=${userId}::uuid and tenant_id=${b.tenantId}::uuid`);
 if(!login)throw new Error('grantRewardsWholeGroup: no such login in this tenant');
 let personId=login.person_id;
 if(!personId){
  const [p]=await owner.db.execute<{id:string}>(sql`insert into person(tenant_id,full_name,primary_email)
   values(${b.tenantId}::uuid,'Fictional Rewards administrator',${randomUUID()+'@rewards-owner.test'}) returning id`);
  personId=p.id;
  await owner.db.execute(sql`update app_user set person_id=${personId}::uuid where id=${userId}::uuid and tenant_id=${b.tenantId}::uuid`);
 }
 const [current]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from employment e where e.tenant_id=${b.tenantId}::uuid and e.person_id=${personId}::uuid
  and e.hired_on<=timezone('Asia/Kuala_Lumpur',now())::date and e.blacklisted_at is null
  and (least(e.resignation_date,e.last_working_date,e.terminated_on) is null or least(e.resignation_date,e.last_working_date,e.terminated_on)>=timezone('Asia/Kuala_Lumpur',now())::date)`);
 if(!current.n){
  // In an archived fictional office (as the fixtures' whole-group Group Rewards holder), so no review roster, company
  // list or headcount includes the administrator.
  const [office]=await owner.db.execute<{id:string}>(sql`insert into company(tenant_id,legal_name,archived_at)
   values(${b.tenantId}::uuid,${'Fictional Rewards administration office '+randomUUID().slice(0,8)},now()) returning id::text as id`);
  const [job]=await owner.db.execute<{id:string}>(sql`insert into employment(tenant_id,person_id,company_id,hired_on,employee_code)
   values(${b.tenantId}::uuid,${personId}::uuid,${office.id}::uuid,'2000-01-01',${'RWO-'+randomUUID().slice(0,8)}) returning id::text as id`);
  // A complete People record (an assignment from the hire date), so no Group structure or People check sees a gap.
  const [dept]=await owner.db.execute<{id:string}>(sql`insert into department(tenant_id,company_id,name)
   values(${b.tenantId}::uuid,${office.id}::uuid,'Fictional Rewards administration office') returning id::text as id`);
  await owner.db.transaction(async tx=>{
   // The assignment guard admits a tenant-bound write only.
   await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);
   await tx.execute(sql`insert into assignment(tenant_id,employment_id,company_id,department_id,employment_type,valid_from)
    values(${b.tenantId}::uuid,${job.id}::uuid,${office.id}::uuid,${dept.id}::uuid,'full_time','2000-01-01')`);
  });
 }
 for(const role of roles)await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision)
  values(${b.tenantId}::uuid,${userId}::uuid,${role},true,1)
  on conflict(tenant_id,user_id,role) do update set active=true,valid_from=null,valid_to=null`);
 return personId;
}

/** For a session context (tenantId + userId): the same grant. Used by shared fixtures that set Rewards up as "the admin". */
export async function grantRewardsToContext(ctx:{tenantId:string;userId?:string|null},roles:readonly RewardsWholeGroupRole[]=['hr_admin']){
 if(!ctx.userId)return;
 await grantRewardsWholeGroup({tenantId:ctx.tenantId},roles,ctx.userId);
}

/** The Security Center administrator a fixture acts as, as Access › Users would record it after the 8610 carry-over was
 *  kept: a group-wide HR Admin or system administrator becomes HR Admin (Rewards) for the whole group; a company HR Admin
 *  becomes HR Admin (Rewards) for those companies. Anyone else is left alone. Idempotent. */
export async function keepCarriedRewardsAdmin(ctx:{tenantId:string;userId?:string|null;personId?:string|null;roles?:readonly string[];grants?:readonly {role:string;companyId:string|null}[]}){
 if(!ctx.userId)return;
 // Only where 8610 is installed: an upgrade test's older prefix keeps its own Security Center behaviour.
 const [installed]=await owner.db.execute<{on:boolean}>(sql`select to_regclass('public.reward_access_carryover') is not null as on`);
 if(!installed?.on)return;
 const admin=(r:string)=>r==='hr_admin'||r==='super_admin';
 const grants=(ctx.grants??[]).filter(g=>admin(g.role));
 const wholeGroup=grants.some(g=>g.companyId===null)||(!ctx.grants?.length&&(ctx.roles??[]).some(admin));
 if(wholeGroup){await grantRewardsWholeGroup({tenantId:ctx.tenantId},['hr_admin'],ctx.userId);return;}
 const companies=[...new Set(grants.map(g=>g.companyId!).filter(Boolean))];
 if(!companies.length)return;
 await grantRewardsWholeGroup({tenantId:ctx.tenantId},[],ctx.userId);
 await owner.db.execute(sql`insert into reward_scope_grant(tenant_id,cycle_id,user_id,role,whole_group,company_ids,valid_from,status,reason,updated_by)
  select ${ctx.tenantId}::uuid,null,${ctx.userId}::uuid,'hr_admin',false,${`{${companies.join(',')}}`}::uuid[],'2000-01-01','active','Fictional HR Admin (Rewards) kept for the test',${ctx.userId}::uuid
  where not exists(select 1 from reward_scope_grant where tenant_id=${ctx.tenantId}::uuid and user_id=${ctx.userId}::uuid and role='hr_admin' and status<>'revoked')`);
}
