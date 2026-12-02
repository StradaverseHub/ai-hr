/** Server-side capability owner. Row confidentiality and route authority remain mandatory. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {type RewardCapability,type RewardPageFacts,rewardPageDestinations,rewardMenuFromFacts} from './access-policy-model';
import {REWARD_ACTIVITY_ACCESS_SQL} from './activity-access';
import {rewardPageRowSql} from './page-rows';
export async function rewardSetupAuthorityTx(tx:Tx,_ctx:SessionContext,companyId:string|null|undefined,operation:'library_view'|'manage'){
 const [r]=await tx.execute<{allowed:boolean}>(sql`select app.reward_setup_allowed(${companyId??null}::uuid,${operation}) as allowed`);
 if(!r?.allowed)throw new Error('This Rewards configuration is not available to you.');
}
/** Board db14e49c: setup authority for one configuration page - the native setup predicate and its Role permissions
 * level (Full = manage, View only = library_view). Row security enforces the same level on the page's tables. */
export type RewardSetupPage='plans.manage'|'pat.manage'|'salary.view'|'bonus.view'|'limits.view';
export async function rewardSetupPageAllowedTx(tx:Tx,page:RewardSetupPage,companyId:string|null|undefined,operation:'library_view'|'manage'){
 const [r]=await tx.execute<{allowed:boolean}>(sql`select app.reward_setup_page_allowed(${companyId??null}::uuid,${page},${operation}) as allowed`);
 return r?.allowed===true;
}
export async function assertRewardCapabilityTx(tx:Tx,unitId:string,capability:RewardCapability){
 const [r]=await tx.execute<{allowed:boolean}>(sql`select app.reward_capability(${unitId}::uuid,${capability}) as allowed`);if(!r?.allowed)throw new Error('Your Rewards role does not permit this action.');
}
export async function assertRewardWritableTx(tx:Tx){
 const [r]=await tx.execute<{viewing:boolean}>(sql`select exists(select 1 from reward_access_view_session where tenant_id=app.current_tenant_id() and viewer_id=app.current_user_id() and ended_at is null and expires_at>now()) as viewing`);
 if(r?.viewing)throw new Error('End the read-only View as session before changing Rewards.');
}
function policyAuditTx(tx:Tx,kind:string,id:string,payload:Record<string,unknown>={}){
 return tx.execute(sql`select app.reward_access_policy_event(${kind},${id}::uuid,${JSON.stringify(payload)}::jsonb)`);
}
export function beginRewardViewAs(ctx:SessionContext,userId:string){z.uuid().parse(userId);return withRewardsTenant(ctx,async tx=>{
 await tx.execute(sql`select app.access_configuration_write_lock()`);
 await tx.execute(sql`select app.reward_view_as_principal(${userId}::uuid)`);
 const ended=await tx.execute<{id:string}>(sql`update reward_access_view_session set ended_at=now() where tenant_id=app.current_tenant_id() and viewer_id=app.current_user_id() and ended_at is null returning id`);
 for(const row of ended)await policyAuditTx(tx,'view-as.ended',row.id);
 const [session]=await tx.execute<{id:string}>(sql`insert into reward_access_view_session(tenant_id,viewer_id,target_id) values(app.current_tenant_id(),app.current_user_id(),${userId}::uuid) returning id`);
 await policyAuditTx(tx,'view-as.started',session.id,{targetUserId:userId});return session.id;
});}
export function endRewardViewAs(ctx:SessionContext){return withRewardsTenant(ctx,async tx=>{const rows=await tx.execute<{id:string}>(sql`update reward_access_view_session set ended_at=now() where tenant_id=app.current_tenant_id() and viewer_id=app.current_user_id() and ended_at is null returning id`);for(const row of rows)await policyAuditTx(tx,'view-as.ended',row.id);});}
export async function rewardViewAsState(ctx:SessionContext){return withRewardsTenant(ctx,async tx=>{
 const [session]=await tx.execute<{id:string;targetId:string}>(sql`select id,target_id as "targetId" from reward_access_view_session where tenant_id=app.current_tenant_id() and viewer_id=app.current_user_id() and ended_at is null and expires_at>now()`);if(!session)return null;
 const [principal]=await tx.execute<{value:SessionContext}>(sql`select app.reward_view_as_principal(${session.targetId}::uuid) as value`);
 const [target]=await tx.execute<{name:string}>(sql`select p.full_name as name from app_user u join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=${session.targetId}::uuid and u.tenant_id=app.current_tenant_id() and app.access_workforce_person(p.id,'workforce.view')`);
 await policyAuditTx(tx,'view-as.used',session.id,{targetUserId:session.targetId});
 const units=await tx.execute<{id:string;company:string;cycle:string}>(sql`select u.id,c.legal_name as company,y.name as cycle from reward_unit u join company c on c.id=u.company_id and c.tenant_id=u.tenant_id join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and 'gr'=any(array(select app.reward_roles(u.id))) and exists(select 1 from reward_member m where m.unit_id=u.id and m.tenant_id=u.tenant_id and m.user_id=${session.targetId}::uuid and app.reward_member_eligible(m.id)) order by c.legal_name,y.year,u.id`);
 return{session,targetName:target?.name??null,principal:{...principal.value,entitlements:ctx.entitlements,entitlementsExempt:ctx.entitlementsExempt},units};
 });}
/** Board 44c00a5d: extra page access is written by the company's Group Rewards setup authority or the whole-group full
 * set-up authority (app.reward_page_grant_writer, migration 8070). */
async function rewardPageGrantWriterTx(tx:Tx,companyId:string){
 const [r]=await tx.execute<{allowed:boolean}>(sql`select app.reward_page_grant_writer(${companyId}::uuid) as allowed`);
 if(!r?.allowed)throw new Error('This Rewards configuration is not available to you.');
}
export async function rewardPersonalPages(ctx:SessionContext){return withRewardsTenant(ctx,async tx=>tx.execute<{id:string;userId:string;companyId:string;capability:string;validFrom:string;validTo:string|null;active:boolean}>(sql`select id,user_id as "userId",company_id as "companyId",capability,valid_from::text as "validFrom",valid_to::text as "validTo",active from reward_page_grant where tenant_id=app.current_tenant_id() and app.reward_page_grant_writer(company_id) order by company_id,user_id,capability`));}
export async function saveRewardPersonalPage(ctx:SessionContext,raw:unknown){const p=z.object({userId:z.uuid(),companyId:z.uuid(),capability:z.enum(['review.view','analytics.view','approvals.view','rules.view']),validFrom:z.iso.date(),validTo:z.iso.date().nullable(),active:z.boolean(),reason:z.string().trim().min(10).max(2000)}).strict().parse(raw);if(p.validTo&&p.validTo<p.validFrom)throw Error('End date must follow start date.');return withRewardsTenant(ctx,async tx=>{await assertRewardWritableTx(tx);await rewardPageGrantWriterTx(tx,p.companyId);const [eligible]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from reward_member m join reward_unit u on u.id=m.unit_id and u.tenant_id=m.tenant_id where m.tenant_id=app.current_tenant_id() and u.company_id=${p.companyId}::uuid and m.user_id=${p.userId}::uuid and u.deleted_at is null and app.reward_member_eligible(m.id)) as allowed`);if(!eligible?.allowed)throw Error('Page exceptions require a currently eligible review seat in this company.');const [before]=await tx.execute(sql`select capability,active,valid_from,valid_to from reward_page_grant where tenant_id=app.current_tenant_id() and user_id=${p.userId}::uuid and company_id=${p.companyId}::uuid and capability=${p.capability} for update`);await tx.execute(sql`insert into reward_page_grant(tenant_id,user_id,company_id,capability,valid_from,valid_to,active,created_by,reason) values(app.current_tenant_id(),${p.userId}::uuid,${p.companyId}::uuid,${p.capability},${p.validFrom}::date,${p.validTo}::date,${p.active},app.current_user_id(),${p.reason}) on conflict(tenant_id,user_id,company_id,capability) do update set valid_from=excluded.valid_from,valid_to=excluded.valid_to,active=excluded.active,reason=excluded.reason`);await policyAuditTx(tx,'personal-page.changed',p.userId,{before:before??null,after:p,reason:p.reason});});}
const groupRewardsAccessCompanyScope = sql`
  select distinct u.company_id as id from reward_unit u
  where u.tenant_id=app.current_tenant_id() and u.deleted_at is null
    and 'gr' in (select app.reward_roles(u.id))
`;
// Native maintenance scope includes the access metadata of preparing reviews.
const maintenanceAccessCompanyScope = sql`
  select distinct u.company_id as id
  from app.reward_maintenance_units(NULL::uuid, false) u
  where app.reward_admin(u.company_id)
`;

export async function rewardAccessPageEntry(ctx: SessionContext) {
  return withRewardsTenant(ctx, async tx => {
    const companies = await tx.execute<{ id: string }>(groupRewardsAccessCompanyScope);
    if (companies.length) return { companies, groupRewards: true };
    return { companies: await tx.execute<{ id: string }>(maintenanceAccessCompanyScope), groupRewards: false };
  });
}

/** Policy and export access remains Group Rewards-only. */
export async function rewardAccessPageCompanies(ctx: SessionContext, exporting = false) {
  return withRewardsTenant(ctx, async tx => {
    if (exporting) await assertRewardWritableTx(tx);
    const companies = await tx.execute<{ id: string }>(groupRewardsAccessCompanyScope);
    if (!companies.length) throw Error('Group Rewards access-page authority is required.');
    return companies;
  });
}
export async function rewardVisibleCompanies(ctx: SessionContext) {
  return withRewardsTenant(ctx, tx => tx.execute<{ id: string; wholeGroup: boolean }>(sql`
    select distinct company_id as id, exists(select 1 from app.reward_current_group_roles()) as "wholeGroup"
    from reward_unit u
    where u.tenant_id = app.current_tenant_id() and u.deleted_at is null
      and (app.reward_admin(u.company_id) or exists(select 1 from app.reward_roles(u.id)))
    union select n."companyId" as id,false as "wholeGroup" from app.reward_preparation_notices() n
  `));
}
export async function rewardSetupEntry(ctx:SessionContext){return withRewardsTenant(ctx,async tx=>{const [entry]=await tx.execute<{manage:boolean;libraries:boolean;bootstrap:boolean}>(sql`select (app.reward_setup_allowed(NULL,'manage') or exists(select 1 from company c where c.tenant_id=app.current_tenant_id() and app.reward_setup_allowed(c.id,'manage'))) as manage,(app.reward_setup_allowed(NULL,'library_view') or exists(select 1 from company c where c.tenant_id=app.current_tenant_id() and app.reward_setup_allowed(c.id,'library_view'))) as libraries,app.is_group_admin() as bootstrap`);return entry??{manage:false,libraries:false,bootstrap:false};});}
/** Explicit platform GroupAdmin bootstrap: module-only authority, never an HR or login grant. */
export async function rewardSetupGrantAdministration(ctx:SessionContext){return withRewardsTenant(ctx,async tx=>{const [actor]=await tx.execute<{allowed:boolean}>(sql`select app.is_group_admin() as allowed`);if(!actor?.allowed)throw Error('Group administrator authority is required.');const users=await tx.execute<{id:string;name:string;active:boolean}>(sql`select u.id,p.full_name as name,(u.archived_at is null and not app.login_blocked(u.id)) as active from app_user u join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.tenant_id=app.current_tenant_id() and app.access_workforce_person(p.id,'workforce.view') order by p.full_name,u.id`);const companies=await tx.execute<{id:string;name:string}>(sql`select id,legal_name as name from company where tenant_id=app.current_tenant_id() and archived_at is null order by legal_name`);const grants=await tx.execute<{id:string;userId:string;companyId:string|null;role:'gr'|'ctro';validFrom:string;validTo:string|null;active:boolean;reason:string;revision:number}>(sql`select id,user_id as "userId",company_id as "companyId",role,valid_from::text as "validFrom",valid_to::text as "validTo",active,reason,revision from reward_setup_grant where tenant_id=app.current_tenant_id() order by created_at desc,id`);return{users,companies,grants};});}
export async function saveRewardSetupGrant(ctx:SessionContext,raw:unknown){const p=z.object({id:z.uuid().nullable(),revision:z.number().int().nonnegative(),userId:z.uuid(),companyId:z.uuid().nullable(),role:z.enum(['gr','ctro']),validFrom:z.iso.date(),validTo:z.iso.date().nullable(),active:z.boolean(),reason:z.string().trim().min(10).max(4000)}).strict().parse(raw);if(p.validTo&&p.validTo<p.validFrom)throw Error('End date must follow start date.');return withRewardsTenant(ctx,async tx=>{const{lockAccessConfigurationWriteTx}=await import('../../core/access-configuration-lock');await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await assertRewardWritableTx(tx);const [actor]=await tx.execute<{allowed:boolean}>(sql`select app.is_group_admin() as allowed`);if(!actor?.allowed)throw Error('Group administrator authority is required.');const [user]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from app_user u join person p on p.id=u.person_id and p.tenant_id=u.tenant_id where u.id=${p.userId}::uuid and u.tenant_id=app.current_tenant_id() and u.archived_at is null and not app.login_blocked(u.id) and app.access_workforce_person(p.id,'workforce.view')) as allowed`);if(p.active&&!user?.allowed)throw Error('Choose a currently authorized login.');if(p.active){const [overlap]=await tx.execute<{exists:boolean}>(sql`select exists(select 1 from reward_setup_grant g where g.tenant_id=app.current_tenant_id() and g.user_id=${p.userId}::uuid and g.company_id is not distinct from ${p.companyId}::uuid and g.role=${p.role} and g.active and g.id is distinct from ${p.id}::uuid and coalesce(g.valid_to,'infinity'::date)>=${p.validFrom}::date and coalesce(${p.validTo}::date,'infinity'::date)>=g.valid_from) as exists`);if(overlap?.exists)throw Error('An active grant already overlaps this user, role and scope.');}let before:unknown=null,id=p.id;if(id){const [old]=await tx.execute<{revision:number;userId:string;companyId:string|null;role:string}>(sql`select revision,user_id as "userId",company_id as "companyId",role,valid_from,valid_to,active,reason from reward_setup_grant where id=${id}::uuid and tenant_id=app.current_tenant_id() for update`);if(!old||old.revision!==p.revision||old.userId!==p.userId||old.companyId!==p.companyId||old.role!==p.role)throw Error('This setup grant changed. Reload before saving.');before=old;await tx.execute(sql`update reward_setup_grant set valid_from=${p.validFrom}::date,valid_to=${p.validTo}::date,active=${p.active},reason=${p.reason},revision=revision+1,updated_at=now() where id=${id}::uuid`);}else{if(p.revision!==0)throw Error('New grants must start at revision zero.');const [added]=await tx.execute<{id:string}>(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,valid_to,active,created_by,reason) values(app.current_tenant_id(),${p.userId}::uuid,${p.companyId}::uuid,${p.role},${p.validFrom}::date,${p.validTo}::date,${p.active},app.current_user_id(),${p.reason}) returning id`);id=added.id;}await policyAuditTx(tx,'setup-authority.changed',id!,{before,after:{...p,id,revision:p.revision+1},reason:p.reason});return id!;});}

/** One statement: every page fact and the seats the v42 menu is cut by. Shared by the page-access list and the menu. */
function rewardPageFacts(ctx:SessionContext){
  return withRewardsTenant(ctx, async tx => {
    const [pages] = await tx.execute<RewardPageFacts>(sql`
      with visible_units as (
        select id, company_id, kind from reward_unit
        where tenant_id = app.current_tenant_id() and deleted_at is null
      )
      , base as (
        select (exists(select 1 from visible_units u where app.reward_capability(u.id, 'review.view') or app.reward_admin(u.company_id))
          or exists(select 1 from app.reward_preparation_notices())) as review
      )
      select
        base.review,
        -- Board ab2ec873: Off-Cycle, Budget, Eligibility & dates and Data Centre also follow their own Role permissions
        -- row (packs/rewards/page-rows.ts); Activity's row is inside REWARD_ACTIVITY_ACCESS_SQL. The same fragments
        -- guard each page's own read, so a typed link is refused with the line.
        base.review and ${rewardPageRowSql('offcycle.view')} as offcycle,
        (app.reward_actor_holds_role('gr') or app.reward_actor_holds_role('ctro') or app.reward_actor_holds_role('ec') or app.reward_actor_holds_role('pbp'))
          and ${rewardPageRowSql('budget.view')} as budget,
        exists(select 1 from visible_units u where app.reward_capability(u.id, 'analytics.view')) as analytics,
        exists(select 1 from visible_units u where app.reward_capability(u.id, 'approvals.view')) as approvals,
        exists(select 1 from visible_units u where app.reward_capability(u.id, 'rules.view')) as rules,
        exists(select 1 from visible_units u where u.kind = 'annual'
          and app.reward_capability(u.id, 'review.view')
          and 'gr' in (select app.reward_roles(u.id))
          and app.reward_level_rank(app.reward_unit_level(u.id, 'promotions.view')) >= 1) as promotions,
        -- Board 44c00a5d: or the full set-up authority (app.reward_full_config_admin(), migration 8050).
        (app.reward_setup_allowed(null, 'manage') and app.reward_actor_holds_role('gr')) or coalesce(app.reward_full_config_admin(), false) as "historyUpload",
        app.reward_setup_allowed(null, 'manage') or coalesce(app.reward_full_config_admin(), false) as manage,
        app.reward_config_page_allowed(null, 'plans.manage', 'library_view') as plans,
        -- Board 60f1fdcd + db14e49c: the configuration editor of the group or of a company, narrowed by the page's row.
        app.reward_config_editor_anywhere() and app.reward_level_rank(app.reward_actor_page_level('pat.manage')) >= 3 as pat,
        app.reward_config_page_allowed(null, 'salary.view', 'library_view') as salary,
        app.reward_config_page_allowed(null, 'bonus.view', 'library_view') as bonus,
        app.is_group_admin() as bootstrap,
        -- 70d5e7c5: Review Set-up for Group Rewards (edit), CTRO and EC (view) on an annual review.
        (exists(select 1 from visible_units u where u.kind = 'annual'
          and exists(select 1 from app.reward_roles(u.id) r where r in ('gr','ctro','ec')))
          -- 9f987772: the creator of a review who holds no seat on it, view only.
          or cardinality(app.reward_config_creator_unit_ids()) > 0) as setup,
        -- fc804e8c + db14e49c: Limit Controls follows its Role permissions row inside app.reward_limit_controls_access().
        app.reward_limit_controls_access() is not null as limits,
        app.reward_role_permission_immediate() as "rolePermissions",
        (exists(${groupRewardsAccessCompanyScope}) or exists(${maintenanceAccessCompanyScope})) as access,
        -- Board 343ae9cf: Cycle readiness is Group Rewards' configuration page; f156ce40 (8000) narrows it by its Role
        -- permissions row inside the page's own authority function.
        coalesce(app.reward_cycle_readiness_allowed(), false) as readiness,
        -- Boards 3d3b46d4 + 7662ab33: Cycle readiness › Companies for any Rewards configuration editor (Group Rewards, CTRO
        -- or HR Admin with authority over a company), the predicate app.reward_cycle_companies uses.
        coalesce(app.reward_config_editor_anywhere(), false) as companies,
        -- Stages 2-5 (Reward Desk v42): each new page's own authority, the same predicate its page and commands use.
        coalesce(app.reward_org_view_allowed(), false) as organisation,
        coalesce(app.reward_org_view_allowed(), false) and ${rewardPageRowSql('eligibility.manage')} as eligibility,
        -- Data Centre: whole-group Group Rewards (Data sets and Data check) or a PBP seat (Data check), as the page's
        -- app.reward_data_check; Group Rewards' datacentre.view row narrows it (a PBP's access is its seat, unchanged).
        ((coalesce(app.reward_setup_allowed(null, 'manage'), false) and app.reward_actor_holds_role('gr'))
          or coalesce(app.reward_full_config_admin(), false)
          or exists(select 1 from visible_units u where u.kind = 'annual'
          and 'pbp' in (select app.reward_roles(u.id)) and app.reward_capability(u.id, 'review.view')))
          and ${rewardPageRowSql('datacentre.view')} as "dataCentre",
        ((app.reward_role_permission_immediate() or app.reward_role_permission_seat())
          and app.reward_level_rank(app.reward_actor_page_level('approvalmatrix.view')) >= 1) as "approvalMatrix",
        ${REWARD_ACTIVITY_ACCESS_SQL} as activity,
        app.reward_actor_holds_role('gr') as "seatGr",
        app.reward_actor_holds_role('ctro') as "seatCtro",
        app.reward_actor_holds_role('ec') as "seatEc",
        app.reward_actor_holds_role('pbp') as "seatPbp",
        app.reward_actor_holds_role('payroll') as "seatPayroll",
        (app.reward_actor_holds_role('bu') or app.reward_actor_holds_role('bg') or app.reward_actor_holds_role('proxy_bg')) as "seatReviewer",
        app.reward_actor_holds_role('hr_admin') as "hrAdmin",
        coalesce(app.reward_full_config_admin(), false) as "fullConfig"
      from base
    `);
    return pages ?? null;
  });
}

/** The pages the viewer may open (page guards use it). Board f25224d0 narrows only the menu, never this list. */
export function rewardNavigation(ctx: SessionContext) {
  return rewardPageFacts(ctx).then(rewardPageDestinations);
}

export function rewardMenuDestinations(ctx: SessionContext) {
  return rewardPageFacts(ctx).then(rewardMenuFromFacts);
}
