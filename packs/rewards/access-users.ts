/** Board b47378d2 — Reward Desk › Access › Users: the one user table and its Add / Edit form.
 *
 * Owners (docs/adr/2026-12-08-rewards-access-single-owner.md, board 6b85f06a): Rewards access has one owner, this page.
 * Security Center roles (role_assignment hr_admin / super_admin) give no Rewards access.
 *  - Company CEO / BU CEO: the Organisation & route seat record (reward_org_seat), changed here or there through the one
 *    writer (packs/rewards/organisation.ts setRewardOrgSeat); the database projects the Reward Desk access.
 *  - PBP, Payroll and the BU CEO's authorised proxy: reward_scope_grant, saved here through app.reward_scope_grant_save
 *    (authority, self rule, last-holder guard "Add a replacement first", projection, the Rewards change-log row (area
 *    access) and a domain event) plus the notice, in one transaction.
 *  - HR Admin (Rewards) for named companies: reward_scope_grant role hr_admin (no cycle), app.reward_hr_admin_grant_save.
 *  - Group Rewards, HR Admin (Rewards), CTRO, Executive Chairman and Group ER contact for the whole group:
 *    reward_group_role_grant through app.reward_group_grant_save, by a holder of full set-up rights (Group Rewards, HR
 *    Admin (Rewards) or CTRO for the whole group); Group Rewards also once through the first set-up door (a group
 *    administrator while the company group has no current Group Rewards). Never oneself.
 *  - Pending confirmation (the one-time carry-over of Security Center admins, 8890): Group Rewards keeps (the grant is
 *    written by the writers above) or revokes each row with app.reward_access_carryover_decide.
 * Each change writes one Activity row in the database; this module sends the notice (the person affected and the Rewards
 * owners, app.reward_config_change_recipients). */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {actorOf,appendEvent} from '../../db/events';
import type {RewardAccessOwnerState,RewardAccessScopeRows} from './access-users-model';

export type RewardAccessUserCode='self'|'scope'|'changed'|'lastHolder'|'lastHolderGroup'|'account'|'proxy'|'invalid'|'forbidden'|'reason'|'exists';
export class RewardAccessUserError extends Error{
 constructor(readonly code:RewardAccessUserCode,readonly role:string|null=null){super(code==='lastHolder'?'Add a replacement first.':code);this.name='RewardAccessUserError';}
}
const uuid=z.uuid();

/** One statement for the cycle's scope grants and Organisation & route seats, and one for its backfill conflicts. */
export async function rewardAccessScopeRows(ctx:SessionContext,cycleId:string|null):Promise<RewardAccessScopeRows>{
 // 6b85f06a: with no annual cycle the read still lists HR Admin (Rewards) for named companies (cycle NULL).
 const cycle=cycleId&&uuid.safeParse(cycleId).success?cycleId:null;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{rows:Omit<RewardAccessScopeRows,'conflicts'>;conflicts:RewardAccessScopeRows['conflicts']}>(sql`
   select app.reward_access_scope_rows(${cycle}::uuid) as rows,app.reward_access_backfill_conflicts(${cycle}::uuid) as conflicts`);
  return {grants:row?.rows?.grants??[],org:row?.rows?.org??[],conflicts:row?.conflicts??[]};
 });
}

/** Board 6b85f06a: the page's one read of the carry-over list, the last quarterly review and the companies HR Admin
 *  (Rewards) may be given for. Empty for anyone the database does not admit. */
export async function rewardAccessOwnerState(ctx:SessionContext):Promise<RewardAccessOwnerState>{
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{s:RewardAccessOwnerState|null}>(sql`select app.reward_access_owner_state() as s`);
  const s=row?.s;
  return {allowed:!!s?.allowed,canDecide:!!s?.canDecide,canReview:!!s?.canReview,lastReview:s?.lastReview??null,carryover:s?.carryover??[],companies:s?.companies??[]};
 });
}

/** Board 6b85f06a: Group Rewards marks the access list as reviewed (quarterly). One Activity row in the database. */
export async function markRewardAccessReviewed(ctx:SessionContext,raw:unknown){
 const note=z.string().trim().max(2000).optional().safeParse(raw);
 if(!note.success)throw new RewardAccessUserError('invalid');
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{r:{reviewedOn:string;changeId:string}}>(sql`select app.reward_access_review_mark(${note.data||null}) as r`).catch(mapError);
  return {reviewedOn:row.r.reviewedOn};
 });
}

const reason=z.string().trim().min(10).max(2000);
/** Extra pages a person may open on top of their role (reward_page_grant), per company of their scope. */
export const rewardExtraPages=['review.view','analytics.view','approvals.view','rules.view'] as const;
/** df0567ea: the whole-group roles of the Users form (scope fixed to Whole group). legacySetupId: an old company-scoped
 *  set-up grant of the same person and role that this save replaces (Edit to Whole group). */
/** 5932fc04: the Group ER contact (er_contact) is a whole-group grant too, saved by a full set-up holder. */
export const rewardWholeGroupFormRoles=['gr','ctro','hr_admin','ec','er_contact'] as const;
const groupSchema=z.object({kind:z.literal('group'),userId:uuid,role:z.enum(rewardWholeGroupFormRoles),status:z.enum(['active','revoked']),revision:z.number().int().nonnegative(),
 validFrom:z.iso.date(),validTo:z.iso.date().nullable(),legacySetupId:uuid.nullable().optional(),reason}).strict()
 .refine(v=>!v.validTo||v.validTo>=v.validFrom,'dates').refine(v=>!v.legacySetupId||v.status==='active','scope');
/** df0567ea: Revoke an old company-scoped set-up grant. */
const setupSchema=z.object({kind:z.literal('setup'),id:uuid,revision:z.number().int().nonnegative(),reason}).strict();
const scopeSchema=z.object({kind:z.literal('scope'),id:uuid.nullable(),revision:z.number().int().nonnegative(),cycleId:uuid,userId:uuid,
 role:z.enum(['pbp','payroll','proxy']),coversUserId:uuid.nullable(),wholeGroup:z.boolean(),companyIds:z.array(uuid).max(500),unitIds:z.array(uuid).max(500),
 validFrom:z.iso.date(),validTo:z.iso.date().nullable(),status:z.enum(['active','revoked']),reason,extraPages:z.array(z.enum(rewardExtraPages)).max(4)}).strict()
 .refine(v=>!v.validTo||v.validTo>=v.validFrom,'dates')
 .refine(v=>v.role==='proxy'?!!v.coversUserId&&!!v.validTo&&v.unitIds.length>0&&!v.wholeGroup&&!v.companyIds.length
  :!v.coversUserId&&!v.unitIds.length&&(v.wholeGroup!==(v.companyIds.length>0)),'scope');
/** 6b85f06a: HR Admin (Rewards) for named companies (reward_scope_grant role hr_admin, no cycle). */
const hrAdminSchema=z.object({kind:z.literal('hr_admin'),id:uuid.nullable(),revision:z.number().int().nonnegative(),userId:uuid,companyIds:z.array(uuid).min(1).max(500),
 validFrom:z.iso.date(),validTo:z.iso.date().nullable(),status:z.enum(['active','revoked']),reason}).strict()
 .refine(v=>!v.validTo||v.validTo>=v.validFrom,'dates');
/** 6b85f06a: Keep or Revoke one Pending confirmation row (Group Rewards). Keep names the scope and dates. */
const carryoverSchema=z.object({kind:z.literal('carryover'),id:uuid,revision:z.number().int().nonnegative(),keep:z.boolean(),wholeGroup:z.boolean(),
 companyIds:z.array(uuid).max(500),validFrom:z.iso.date().nullable(),validTo:z.iso.date().nullable(),reason}).strict()
 .refine(v=>!v.keep||(!!v.validFrom&&(!v.validTo||v.validTo>=v.validFrom)),'dates')
 .refine(v=>!v.keep||v.wholeGroup!==(v.companyIds.length>0),'scope');
export const rewardAccessUserSchema=z.discriminatedUnion('kind',[groupSchema,scopeSchema,setupSchema,hrAdminSchema,carryoverSchema]);
export type RewardAccessUserInput=z.infer<typeof rewardAccessUserSchema>;

function pgText(error:unknown){const e=error as {code?:unknown;message?:unknown;cause?:{code?:unknown;message?:unknown}};
 return {code:String(e?.cause?.code??e?.code??''),message:`${String(e?.message??'')} ${String(e?.cause?.message??'')}`};}
function mapError(error:unknown):never{
 if(error instanceof RewardAccessUserError)throw error;
 const {code,message}=pgText(error);
 // df0567ea: the one whole-group guard (8070 trigger, per role since 8120): the last current holder of that role.
 if(/reward-last-full-config-holder: (\w+)/.test(message))throw new RewardAccessUserError('lastHolderGroup',/reward-last-full-config-holder: (\w+)/.exec(message)![1]);
 if(/last-holder: (\w+)/.test(message))throw new RewardAccessUserError('lastHolder',/last-holder: (\w+)/.exec(message)![1]);
 // Board 44c00a5d's whole-group guard (app.reward_save_group_role): the last active holder of a whole-group role.
 if(/last active|replacement first/i.test(message))throw new RewardAccessUserError('lastHolder');
 if(/Group Rewards decides|Group Rewards reviews/.test(message))throw new RewardAccessUserError('forbidden');
 if(/own Rewards access|independent group administrator/i.test(message))throw new RewardAccessUserError(/own Rewards access/.test(message)?'self':'forbidden');
 // One live grant per person, role and cycle (reward_scope_grant_live): edit the row instead.
 if(code==='23505')throw new RewardAccessUserError('exists');
 if(code==='42501')throw new RewardAccessUserError('forbidden');
 if(code==='40001'||/changed\. Reload/.test(message))throw new RewardAccessUserError('changed');
 if(/proxy/.test(message))throw new RewardAccessUserError('proxy');
 if(/active existing login|active employee|eligible employee/i.test(message))throw new RewardAccessUserError('account');
 if(code==='22023'||code==='23514')throw new RewardAccessUserError(/scope/.test(message)?'scope':'invalid');
 throw error;
}

const actorNameSql=sql`(select p.full_name from app_user u left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id())`;
/** The co-administrator notice for a whole-group role change (the definer wrote the one Activity row). */
function notifyChange(ctx:SessionContext,tx:Tx,changeId:string,action:string,label:string,actor:string|null,reason:string,highImpact:boolean,area:'group_role'|'access'='group_role'){
 return appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'rewards-config',aggregateId:changeId,eventType:'rewards-config.changed',actor:actorOf(ctx),
  payload:{area,action,itemLabel:label,changedCount:1,actorName:actor??null,reason:reason.slice(0,300),highImpact}});
}

/** Add or change one user's Reward Desk access from the Users table. Returns the next address for the in-app redraw. */
export async function saveRewardAccessUser(ctx:SessionContext,raw:unknown){
 const parsed=rewardAccessUserSchema.safeParse(raw);
 if(!parsed.success)throw new RewardAccessUserError(parsed.error.issues.some(i=>i.path.includes('reason'))?'reason':parsed.error.issues.some(i=>i.message==='scope')?'scope':'invalid');
 const input=parsed.data;
 if(input.kind==='setup'){
  return withRewardsTenant(ctx,async tx=>{
   const [row]=await tx.execute<{r:{revision:number;changeId:string;label:string;highImpact:boolean};actor:string|null}>(sql`
    select app.reward_setup_grant_retire(${input.id}::uuid,${input.revision},${input.reason}) as r,${actorNameSql} as actor`).catch(mapError);
   await notifyChange(ctx,tx,row.r.changeId,'revoked',row.r.label,row.actor,input.reason,true);
   return {saved:true,revision:row.r.revision};
  });
 }
 if(input.kind==='carryover'){
  return withRewardsTenant(ctx,async tx=>{
   const [row]=await tx.execute<{r:{kept:boolean;changeId:string;label:string;highImpact:boolean;revision:number;area:'group_role'|'access';action:string};actor:string|null}>(sql`
    select app.reward_access_carryover_decide(${input.id}::uuid,${input.revision},${input.keep},${input.wholeGroup},${`{${input.companyIds.join(',')}}`}::uuid[],
     ${input.validFrom}::date,${input.validTo}::date,${input.reason}) as r,${actorNameSql} as actor`).catch(mapError);
   await notifyChange(ctx,tx,row.r.changeId,row.r.action,row.r.label,row.actor,input.reason,!!row.r.highImpact,row.r.area);
   return {saved:true,revision:row.r.revision};
  });
 }
 if(input.userId===ctx.userId)throw new RewardAccessUserError('self');
 if(input.kind==='hr_admin'){
  return withRewardsTenant(ctx,async tx=>{
   const [row]=await tx.execute<{r:{id:string;revision:number;changeId:string;label:string;highImpact:boolean};actor:string|null}>(sql`
    select app.reward_hr_admin_grant_save(${input.id}::uuid,${input.revision},${input.userId}::uuid,${`{${input.companyIds.join(',')}}`}::uuid[],
     ${input.validFrom}::date,${input.validTo}::date,${input.status},${input.reason}) as r,${actorNameSql} as actor`).catch(mapError);
   await notifyChange(ctx,tx,row.r.changeId,input.id?(input.status==='revoked'?'scope-revoked':'scope-changed'):'scope-granted',row.r.label,row.actor,input.reason,!!row.r.highImpact,'access');
   return {saved:true,id:row.r.id,revision:row.r.revision};
  });
 }
 if(input.kind==='group'){
  return withRewardsTenant(ctx,async tx=>{
   const [row]=await tx.execute<{r:{revision:number;changed:boolean;changeId?:string;action?:string;label?:string;highImpact?:boolean};actor:string|null}>(sql`
    select app.reward_group_grant_save(${input.userId}::uuid,${input.role},${input.status==='active'},${input.revision},${input.validFrom}::date,${input.validTo}::date,
     ${input.reason},${input.legacySetupId??null}::uuid) as r,${actorNameSql} as actor`).catch(mapError);
   if(row.r.changed&&row.r.changeId)await notifyChange(ctx,tx,row.r.changeId,row.r.action??'edited',row.r.label??'',row.actor,input.reason,!!row.r.highImpact);
   return {saved:true,revision:row.r.revision};
  });
 }
 return withRewardsTenant(ctx,async tx=>{
  const role=input.role==='proxy'?'bg':input.role;
  const [row]=await tx.execute<{r:{id:string;revision:number;companies:string[];scope:string[];changed:number;changeId:string;label:string;highImpact:boolean};actor:string|null}>(sql`
   select app.reward_scope_grant_save(${input.id}::uuid,${input.revision},${input.cycleId}::uuid,${input.userId}::uuid,${role},${input.coversUserId}::uuid,
    ${input.wholeGroup},${`{${input.companyIds.join(',')}}`}::uuid[],${`{${input.unitIds.join(',')}}`}::uuid[],${input.validFrom}::date,${input.validTo}::date,
    ${input.status},${input.reason}) as r,
    (select p.full_name from app_user u left join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=app.current_user_id() and u.tenant_id=app.current_tenant_id()) as actor`).catch(mapError);
  // Extra pages: set-based over the scope's companies (the projection above gave the person their seats there). Row
  // security on reward_page_grant admits Group Rewards set-up authority for each company; a refusal rolls everything back.
  const extras=input.status==='active'?[...new Set(input.extraPages)]:[],scopeCompanies=input.status==='active'?row.r.scope??[]:[],all=row.r.companies??[];
  if(all.length){
   const companies=`{${all.join(',')}}`,inScope=`{${scopeCompanies.join(',')}}`,caps=`{${extras.join(',')}}`;
   if(extras.length&&scopeCompanies.length)await tx.execute(sql`insert into reward_page_grant(tenant_id,user_id,company_id,capability,valid_from,valid_to,active,created_by,reason)
    select app.current_tenant_id(),${input.userId}::uuid,c.id,k.cap,${input.validFrom}::date,${input.validTo}::date,true,app.current_user_id(),${input.reason}
    from unnest(${inScope}::uuid[]) c(id) cross join unnest(${caps}::text[]) k(cap)
    where exists(select 1 from reward_member m join reward_unit u on u.id=m.unit_id and u.tenant_id=m.tenant_id where m.tenant_id=app.current_tenant_id()
     and m.user_id=${input.userId}::uuid and u.company_id=c.id and u.deleted_at is null and app.reward_member_eligible(m.id))
    on conflict(tenant_id,user_id,company_id,capability) do update set valid_from=excluded.valid_from,valid_to=excluded.valid_to,active=true,reason=excluded.reason`).catch(mapError);
   await tx.execute(sql`update reward_page_grant set active=false,reason=${input.reason} where tenant_id=app.current_tenant_id() and user_id=${input.userId}::uuid and active
    and company_id=any(${companies}::uuid[]) and not (company_id=any(${inScope}::uuid[]) and capability=any(${caps}::text[]))`).catch(mapError);
  }
  // The definer wrote the Activity row; one co-administrator notice per save, as recordRewardConfigChangeTx sends.
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'rewards-config',aggregateId:row.r.changeId,eventType:'rewards-config.changed',actor:actorOf(ctx),
   payload:{area:'access',action:input.id?(input.status==='revoked'?'scope-revoked':'scope-changed'):'scope-granted',itemLabel:row.r.label,changedCount:1,actorName:row.actor??null,
    reason:input.reason.slice(0,300),highImpact:row.r.highImpact}});
  return {saved:true,id:row.r.id,revision:row.r.revision};
 });
}
