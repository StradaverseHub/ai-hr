/** Board 6b85f06a (migration 8610): Security Center roles (role_assignment hr_admin / super_admin) give no Rewards access.
 * A fixture that needs a Rewards administrator gives the login a Rewards grant, exactly as Access › Users does:
 * a whole-group reward_group_role_grant (HR Admin (Rewards) by default: the rights the Security Center group administrator
 * used to have in Rewards). The grant holder must be a current employee (app.reward_group_person_eligible), so a login
 * without a person is first linked to a fictional person, and a person without a current employment is given one in the
 * tenant's first company (no department or business unit, so no review population changes). All data is fictional. */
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
 if(!current.n)await owner.db.execute(sql`insert into employment(tenant_id,person_id,company_id,hired_on,employee_code)
  select ${b.tenantId}::uuid,${personId}::uuid,c.id,'2020-01-01',${'RWO-'+randomUUID().slice(0,8)} from company c where c.tenant_id=${b.tenantId}::uuid order by c.created_at,c.id limit 1`);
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
