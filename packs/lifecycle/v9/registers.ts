/** AI-native rebuild, phase 3 slice P3-5 — the HR registers' open cases, as one bounded read, and the registers' menu row
 * with the menu's own rule for it (docs/adr/2026-12-14-ai-native-rebuild.md, "P3-5 The HR joiner and leaver registers").
 *
 * New Joiners and Leavers are two views of one page, /lifecycle/v9. Their loaders (v9Workspace, onboardingList) read every
 * case the tenant ever had, the configuration and the staff list, and check signers company by company, so they are not
 * reused here. This reads only the open cases, in one statement, as the caller, under row security:
 *  - joiners are the native onboarding cases (lc_onboarding_case), read only by someone the New Joiners page lists them
 *    for (app.onboarding_v9_page_reader or app.onboarding_v9_record_reader, as the page's actor.page or actor.records),
 *    and open while being prepared, or submitted with a task not done or the current equipment requisition not handed
 *    over (the active part of lib/onboarding-model.ts visibleRecentJoiner, with its JavaScript truthiness and its facts
 *    rule, a present source value over the local one, as packs/lifecycle/onboarding/navigation-count.ts reads them);
 *  - leavers are the V9 offboarding cases (lc_v9_case, module 'off'), which row security shows only to the Offboarding
 *    module's members for the companies they administer (app.lc_v9_off_access), open while being prepared or submitted;
 *  - both narrowed to the caller's own company list (core/read.ts allowedCompaniesTx), an HR administrator's to the
 *    companies that role covers (registerCompanies, which the register page asks too, app/lifecycle/v9/read-workspace.ts):
 *    the joiner readers are group-wide, so a company they merely work at would otherwise show them its joiners. That list
 *    is the one other statement, in the same read-only transaction; a login with no person and no grant has none and
 *    reads nothing.
 * Only the stage, the date, task and item counts, the person's name and the company's name are selected. No identity
 * number, contact detail, pay, bank, reason, document, note, case number or record id is read. */
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../../db/client';
import {isRoleCovered} from '../../../core/admin-company-scope';
import {withLifecycleTenant} from '../../../core/module-gate';
import {todayInKualaLumpur} from '../../../lib/hr-date';

/** The most open cases lifecycle.open_cases lists. The owner reads one more, to say whether there are more. */
export const LIFECYCLE_OPEN_CASES_MAX=50;

export type LifecycleOpenCase=Readonly<{
 kind:'joiner'|'leaver';
 /** The case's own state: being prepared (`pending`) or submitted and under way (`submitted`). */
 stage:string;
 /** The joiner's start date or the leaver's last working day, as stored on the case; null when it is not a date. */
 date:string|null;
 openTasks:number;
 /** Open tasks whose due date is before the HR date. */
 overdueTasks:number;
 /** The leaver's company items not back: still to be returned, or recorded as not returned. Zero for a joiner. */
 itemsNotReturned:number;
 name:string;
 company:string}>;
export type LifecycleOpenCases=Readonly<{cases:readonly LifecycleOpenCase[];total:number}>;

type Row={kind:string;stage:string;on_day:string|null;open_tasks:number;overdue_tasks:number;items_not_returned:number;name:string;company:string;total:number};
const NONE:LifecycleOpenCases=Object.freeze({cases:Object.freeze([]),total:0});

const ADMIN_ROLES:ReadonlySet<string>=new Set(['hr_admin','super_admin']);
/** The companies whose registers the caller reads. An HR administrator: only those an administrator role covers (board
 * 3a58ec92), asked with the administrator grants alone, so neither working at another company nor a manager role there
 * adds it. Anyone else is a member of a joiner viewing group, holds no administrator role, and reads their own companies.
 * This only narrows; row security still decides every row. */
async function registerCompanies(tx:Tx,ctx:SessionContext):Promise<string[]>{
 const {allowedCompaniesTx}=await import('../../../core/read');
 const adminGrants=(ctx.grants??[]).filter(grant=>ADMIN_ROLES.has(grant.role));
 const administers=adminGrants.length>0||(ctx.roles??[]).some(role=>ADMIN_ROLES.has(role));
 const companies=administers
  ?(await allowedCompaniesTx(tx,{...ctx,grants:adminGrants})).filter(isRoleCovered)
  :await allowedCompaniesTx(tx,ctx);
 return companies.map(company=>company.id);
}

/** The same companies for the register page, which narrows both registers to them before anything reaches the browser. */
export function lifecycleRegisterCompanyIds(ctx:SessionContext):Promise<string[]>{
 return withLifecycleTenant(ctx,tx=>registerCompanies(tx,ctx),{readOnlySnapshot:true});
}

/** The open joiners and leavers on the registers the caller may see, soonest date first (no date last), at most
 * LIFECYCLE_OPEN_CASES_MAX + 1, with how many there are in all. One read-only transaction: the caller's company list,
 * then one set-based statement over both registers. No lock, no loop per company or per case. */
export async function openLifecycleCases(ctx:SessionContext):Promise<LifecycleOpenCases>{
 const today=todayInKualaLumpur();
 return withLifecycleTenant(ctx,async (tx):Promise<LifecycleOpenCases>=>{
  const companies=await registerCompanies(tx,ctx);
  if(!companies.length)return NONE;
  const scope='{'+companies.join(',')+'}';
  const rows=await tx.execute<Row>(sql`with open_case as (
    select 'joiner'::text as kind,j.company_id,j.data->>'state' as stage,
     case when jsonb_typeof(j.data->'source')='object' and (j.data->'source') ? 'joinDate' then j.data#>>'{source,joinDate}' else j.data#>>'{local,joinDate}' end as raw_day,
     case when jsonb_typeof(j.data->'source')='object' and (j.data->'source') ? 'fullName' then j.data#>>'{source,fullName}' else j.data#>>'{local,fullName}' end as name,
     (select count(*) from jsonb_array_elements(case when jsonb_typeof(j.data->'tasks')='array' then j.data->'tasks' else '[]'::jsonb end) t(task)
       where t.task->>'status' is distinct from 'done')::int as open_tasks,
     (select count(*) from jsonb_array_elements(case when jsonb_typeof(j.data->'tasks')='array' then j.data->'tasks' else '[]'::jsonb end) t(task)
       where t.task->>'status' is distinct from 'done' and t.task->>'dueOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and t.task->>'dueOn'<${today})::int as overdue_tasks,
     0 as items_not_returned,j.created_at,j.id
    from lc_onboarding_case j
    where (select app.onboarding_v9_page_reader() or app.onboarding_v9_record_reader())
     and j.company_id=any(${scope}::uuid[])
     and (j.data->>'state'='pending' or (j.data->>'state'='submitted' and (
      exists(select 1 from jsonb_array_elements(case when jsonb_typeof(j.data->'tasks')='array' then j.data->'tasks' else '[]'::jsonb end) t(task)
       where t.task->>'status' is distinct from 'done')
      or exists(select 1 from (select r.req from jsonb_array_elements(case when jsonb_typeof(j.data->'requisitions')='array' then j.data->'requisitions' else '[]'::jsonb end)
        with ordinality r(req,ord) where coalesce(r.req->'cancelledAt','null'::jsonb) in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)
        order by r.ord limit 1) current_requisition
       where coalesce(current_requisition.req->'handedAt','null'::jsonb) in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)))))
    union all
    select 'leaver'::text,l.company_id,l.data->>'state',l.data->'facts'->>'lastDay',l.data->'facts'->>'name',
     (select count(*) from jsonb_array_elements(case when jsonb_typeof(l.data->'tasks')='array' then l.data->'tasks' else '[]'::jsonb end) t(task)
       where t.task->>'status' in ('todo','progress'))::int,
     (select count(*) from jsonb_array_elements(case when jsonb_typeof(l.data->'tasks')='array' then l.data->'tasks' else '[]'::jsonb end) t(task)
       where t.task->>'status' in ('todo','progress') and t.task->>'dueOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and t.task->>'dueOn'<${today})::int,
     (select count(*) from jsonb_array_elements(case when jsonb_typeof(l.data->'items')='array' then l.data->'items' else '[]'::jsonb end) i(item)
       where i.item->>'status' in ('todo','progress','notReturned'))::int,
     l.created_at,l.id
    from lc_v9_case l
    where l.module='off' and l.data->>'state' in ('pending','submitted') and l.company_id=any(${scope}::uuid[])
   )
   select o.kind,o.stage,case when o.raw_day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then o.raw_day end as on_day,
    o.open_tasks,o.overdue_tasks,o.items_not_returned,coalesce(o.name,'') as name,coalesce(c.legal_name,'') as company,(count(*) over ())::int as total
   from open_case o left join company c on c.id=o.company_id
   order by on_day asc nulls last,o.created_at asc,o.id asc
   limit ${LIFECYCLE_OPEN_CASES_MAX+1}`);
  if(!rows.length)return NONE;
  return {total:Number(rows[0].total),cases:rows.map(row=>({kind:row.kind==='leaver'?'leaver' as const:'joiner' as const,stage:row.stage,date:row.on_day,
   openTasks:Number(row.open_tasks),overdueTasks:Number(row.overdue_tasks),itemsNotReturned:Number(row.items_not_returned),name:row.name,company:row.company}))};
 },{readOnlySnapshot:true});
}

/**
 * The registers' menu question, as ONE boolean expression: does the shell show this login New Joiners or Leavers? Both
 * rows need On/Off Boarding's V9 access (onboardingNavigation's `v9`: a group administrator, or a V9 configuration the
 * login can read) and then their own reader: New Joiners app.onboarding_v9_page_reader(), Leavers app.lc_v9_off_access()
 * (lib/navigation/shell-resolver.ts lifecycleNavigation). Every part is the database function the shell itself asks;
 * for a login that reads either register, onboardingNavigation's TypeScript reduces to this, which
 * test/lifecycle-registers-tool-contract-db.test.ts checks login by login. Null without a login.
 */
function registersPresenceSql(ctx:SessionContext){
 if(!ctx.userId)return null;
 return sql`(app.onboarding_v9_page_reader() or app.lc_v9_off_access()) and (app.is_group_admin() or app.onboarding_v9_checklists() is not null)`;
}

/**
 * The registers' menu row and the menu's own rule for it, handed to the tool catalogue with the pack's contracts so its
 * `module_staff` tools sit on this row by this rule (AI-native rebuild P3-4, P3-5). /lifecycle/v9 is the New Joiners row
 * and the page both registers are views of. No grant alone shows it (an administrator needs a place in On/Off Boarding's
 * access too), so `shown` is never true and the session's one statement asks `presence`. Plain data: no query here.
 */
export const LIFECYCLE_STAFF_ROW=Object.freeze({
 href:'/lifecycle/v9',
 shown:():boolean=>false,
 presence:registersPresenceSql,
});
