/**
 * Shared approval authorization (used by leave + attendance corrections).
 *
 * RLS already controls *visibility* (an employee can read their own rows, a manager
 * their reports', an admin everything), and it makes self rows *writable* — so the
 * decide path must add the policy guard the database can't express:
 *   - no self-approval (super_admin keeps a sole-admin escape hatch for tiny firms);
 *   - only an admin or the subject's *active administrative* manager may decide;
 *   - an HR role counts only in the companies it was given for (AdminStanding below).
 * Every decision is still evented with the real actor.
 */
import { and, eq, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { employment, reportingLine } from '../db/schema';
import {AssignedWorkPrincipalUnavailableError} from '../lib/assigned-work';

/** Task metadata is not an approval capability. Recheck actual login/claims and any JS person binding
 * before asking the canonical current-decision guard; broader HR visibility is not an own identity.
 */
export async function assertAssignedWorkPrincipalTx(tx:Tx,ctx:SessionContext){
 const [proof]=await tx.execute(assignedWorkPrincipalSql(ctx)) as unknown as {ok:boolean}[];
 if(!ctx.userId||!proof?.ok)throw new AssignedWorkPrincipalUnavailableError();
}
/** The statement assertAssignedWorkPrincipalTx sends (a request preamble answers it ahead, decision 12). */
export function assignedWorkPrincipalSql(ctx:SessionContext){
 return sql`SELECT (app.principal_snapshot_current()
  AND (${ctx.personId??null}::uuid IS NULL OR app.is_self_person(${ctx.personId??null}::uuid))) AS ok`;
}

/** Only this gate's explicit authority refusals may be omitted from an actionable read. Database,
 * configuration and unknown-subject failures must propagate rather than masquerading as no tasks. */
export function isApprovalDecisionRefusal(error:unknown,label:string):boolean{
 return error instanceof Error&&error.constructor===Error&&[
  `You cannot decide your own ${label}`,
  `Only an admin or the administrative manager can decide this ${label}`,
 ].includes(error.message);
}

/** Whole-stack review H4: the subject lookup assertCanDecide makes, for many employments in one statement. Each
 * per-row statement pays the employment RLS policy setup again (about 165 ms at 2000 employments). */
export async function subjectPersonIdsTx(tx:Tx,employmentIds:readonly string[]):Promise<ReadonlyMap<string,string>>{
 if(!employmentIds.length)return new Map();
 const rows=await tx.select({id:employment.id,personId:employment.personId}).from(employment).where(inArray(employment.id,[...employmentIds]));
 return new Map(rows.map(row=>[row.id,row.personId]));
}

/* ── An HR role counts only in the companies it was given for (owner, 22 December 2026) ─────────────────────────────
 * `ctx.roles` is the union of a person's roles over every company, so it cannot say which company an HR Admin role was
 * given for. Row-level security does not say it either: a manager sees their own team and a stand-in reads the requests
 * of people they cannot see, whatever their HR role is for. So a gate that acts on one employee asks for the caller's
 * standing for THAT employee: the role counts in its own company, in that company's subsidiaries, and everywhere when it
 * was given group-wide (app.is_admin_for). Elsewhere the caller is what they are there: a manager, a stand-in or a named
 * approver. docs/adr/2026-12-22-hr-role-counts-in-its-own-companies.md. */
export type AdminStanding=Readonly<{admin:boolean;superAdmin:boolean}>;
export const NO_ADMIN_STANDING:AdminStanding=Object.freeze({admin:false,superAdmin:false});
const isAdminRoleName=(role:string)=>role==='hr_admin'||role==='super_admin';
/** How far the caller's HR role reaches: `group` and `none` need no question to the database. A context without grants is
 * group-wide, as its database session is (db/client.ts tenantSessionIdentity). */
function adminReach(ctx:SessionContext):'none'|'companies'|'group'{
 if(!(ctx.roles??[]).some(isAdminRoleName))return 'none';
 return !ctx.grants||ctx.grants.some(grant=>isAdminRoleName(grant.role)&&grant.companyId==null)?'group':'companies';
}
/** Whether the caller's HR role covers every company, so that no list or control needs the company question. */
export const administersEveryCompany=(ctx:SessionContext)=>adminReach(ctx)==='group';
/** The standing that adminStandingTx's answer gives, for a list that read the answer itself (administersEmploymentSql). */
export const standingWhere=(ctx:SessionContext,administers:boolean):AdminStanding=>
 administers?{admin:true,superAdmin:(ctx.roles??[]).includes('super_admin')}:NO_ADMIN_STANDING;
/** The caller's standing for one employee. One short question, asked only of an HR role given for named companies. */
export async function adminStandingTx(tx:Tx,ctx:SessionContext,employmentId:string):Promise<AdminStanding>{
 const reach=adminReach(ctx);
 if(reach!=='companies')return standingWhere(ctx,reach==='group');
 const [row]=await tx.execute<{administers:boolean}>(sql`select app.can_admin_employment(${employmentId}::uuid) as administers`);
 return standingWhere(ctx,row?.administers===true);
}
/** The caller's standing for many employees: one set read for each 1,000 of them, never a question per employee. */
export async function adminStandingsTx(tx:Tx,ctx:SessionContext,employmentIds:readonly string[]):Promise<(employmentId:string)=>AdminStanding>{
 const reach=adminReach(ctx);
 if(reach!=='companies'){const everywhere=standingWhere(ctx,reach==='group');return ()=>everywhere;}
 const administered=new Set<string>(),ids=[...new Set(employmentIds)];
 for(let offset=0;offset<ids.length;offset+=1000){
  const rows=await tx.select({id:employment.id}).from(employment)
   .where(and(inArray(employment.id,ids.slice(offset,offset+1000)),sql`${employment.companyId}=any(${administeredCompanyIdsSql})`));
  for(const row of rows)administered.add(row.id);
 }
 return employmentId=>standingWhere(ctx,administered.has(employmentId));
}
/** The employees, of those named, whose HR the caller is: for a screen that offers an HR control per employee. */
export function administeredEmploymentIds(ctx:SessionContext,employmentIds:readonly string[]):Promise<ReadonlySet<string>>{
 return withTenant(ctx,async tx=>{const standing=await adminStandingsTx(tx,ctx,employmentIds);return new Set(employmentIds.filter(id=>standing(id).admin));});
}
/** The companies the caller's HR role was given for, with their subsidiaries: migration 7760's answer, one uncorrelated
 * sub-select that a statement evaluates once. For the `companies` reach only: a group-wide role has no list. */
const administeredCompanyIdsSql=sql`array(select administered_company.id::uuid
 from jsonb_object_keys(coalesce(app.employment_admin_maps(true)->'a'->'ids','{}'::jsonb)) as administered_company(id))`;

/** assertCanDecide's first two rules for a subject whose person and whose standing are already known: 'refused' for
 * self-approval (not a super_admin), 'allowed' for an admin role that counts here, and null when the remaining rules
 * (administrative manager, delegation) must run through assertCanDecide itself. Same rules, same order. */
export function decideByRoleForKnownSubject(ctx:SessionContext,subjectPersonId:string|undefined,standing:AdminStanding):'allowed'|'refused'|null{
 if(ctx.personId!=null&&subjectPersonId===ctx.personId&&!standing.superAdmin)return 'refused';
 return standing.admin&&subjectPersonId!==undefined?'allowed':null;
}

export async function assertCanDecide(
  tx: Tx,
  ctx: SessionContext,
  subjectEmploymentId: string,
  label: string,
  // R44 delegation (Phase 2): the module/task this decision belongs to. When supplied, a SCOPED delegation
  // only authorises the delegate if it covers this (module, taskType) — a whole-scope (no scope rows)
  // delegation still covers everything. When OMITTED (legacy callers: profile, performance, …) the
  // 1-arg helper runs → whole-scope behaviour, unchanged.
  scope?: { module: string; taskType: string },
  /** The caller's standing for this subject, when the caller has read it already (an approval level). A list must pass it:
   * without it an HR role given for named companies costs one more question for every waiting request. */
  known?: AdminStanding,
): Promise<void> {
  const { admin: isAdminRole, superAdmin: isSuperAdmin } = known ?? await adminStandingTx(tx, ctx, subjectEmploymentId);
  const [subject] = await tx
    .select({ personId: employment.personId })
    .from(employment)
    .where(eq(employment.id, subjectEmploymentId))
    .limit(1);
  const isSelf = ctx.personId != null && subject?.personId === ctx.personId;
  // Self-approval ban (task #84) — preserved against the SUBJECT. A delegate who is themselves the
  // subject (or routed into their own approval chain) is still blocked below by this guard, never
  // re-opened by the delegation branch.
  if (isSelf && !isSuperAdmin) throw new Error(`You cannot decide your own ${label}`);
  if (isAdminRole) return;
  const mgr = ctx.personId
    ? await tx
        .select({ id: reportingLine.id })
        .from(reportingLine)
        .innerJoin(employment, eq(employment.id, reportingLine.managerEmploymentId))
        .where(
          and(
            eq(reportingLine.subordinateEmploymentId, subjectEmploymentId),
            eq(reportingLine.lineType, 'administrative'),
            // The line must be in its effective window NOW — not future-dated, not ended. Matches
            // currentAdminManager (perf spawn); previously this checked only isNull(validTo), so a
            // not-yet-effective or future-ending line could authorise a decision.
            lte(reportingLine.validFrom, sql`current_date`),
            or(isNull(reportingLine.validTo), sql`${reportingLine.validTo} > current_date`),
            isNull(reportingLine.supersededAt),
            eq(employment.personId, ctx.personId),
          ),
        )
        .limit(1)
    : [];
  if (mgr.length > 0) return;

  // Delegation branch (ADR-0052 Step 4): the caller is a valid decider if an ACTIVE `delegate` edge
  // names them as the delegate AND the delegator is the subject's CURRENT direct administrative manager —
  // re-validated at decision time (not merely at create time), window covering current_date, delegator
  // still live, ONE hop only (no transitive chaining). This is encoded once in the SECURITY-DEFINER
  // helper app.can_decide_via_delegation, which we reuse here: the delegate cannot SEE the delegator's
  // employment under RLS (no visibility inheritance), so an in-statement join through `employment` would
  // be wrongly filtered — the definer helper resolves it without leaking visibility. The self-ban above
  // already blocked a delegate who is the subject.
  //
  // R51 (baf56348, migration 0286): ALWAYS the 3-arg overload. NULL module/task = no module filter
  // (byte-identical to the old 1-arg decide behaviour), so the legacy scope-less callers (profile,
  // performance, offboarding, employment review — travel was one until b833a077/r362 removed it) keep
  // their whole-scope semantics — while the new ORG gate
  // inside the function now applies to every decide path through this one chokepoint.
  if (ctx.personId) {
    const res = scope
      ? await tx.execute(
          sql`SELECT app.can_decide_via_delegation(${subjectEmploymentId}, ${scope.module}, ${scope.taskType}) AS ok`,
        )
      : await tx.execute(sql`SELECT app.can_decide_via_delegation(${subjectEmploymentId}, NULL, NULL) AS ok`);
    const ok = (res as unknown as { ok: boolean }[])[0]?.ok;
    if (ok) return;
  }
  throw new Error(`Only an admin or the administrative manager can decide this ${label}`);
}

/** SQL twins of the two guards above, for the one-statement Home task read (core/account-task-bundle.ts). Each is
 * the same rule in the same order, evaluated in the caller's own session, so every table read keeps the caller's
 * row-level security exactly as the TypeScript guard's statements do. A comparison the guard makes in JavaScript
 * (the subject's person against ctx.personId) compares text here; one the guard sends to SQL stays a SQL comparison.
 * The role facts come from ctx, as in the guards. test/performance/home-manager-card-reads.hosted-diagnostic.ts proves both
 * equal per fixture person, and test/hr-admin-other-company.test.ts for an HR role given for another company. */
/** What a task statement reads once about its caller and passes to every section (core/account-task-bundle.ts): `own`,
 * callerOwnEmploymentIdsSql's array, and `companies`, administeredCompanyIdsSql's (absent when the caller needs none). */
export type TaskCallerSql=Readonly<{own:SQL;companies?:SQL}>;
/** Whether an HR role counts for one request's employee. A constant for a group-wide role and for no HR role, so that the
 * text a statement plans does not change for them; otherwise a comparison of the employee's own company. */
export type AdministersSql=boolean|SQL;
/** adminStandingTx's `admin` from the company of the request's employee, which every waiting row already carries. No
 * employment is read and no function is called per request. */
export function administersCompanySql(ctx:SessionContext,company:SQL,caller?:TaskCallerSql):AdministersSql{
 const reach=adminReach(ctx);
 return reach==='companies'?sql`coalesce(${company}=any(${caller?.companies??administeredCompanyIdsSql}),false)`:reach==='group';
}
/** adminStandingTx's `admin` as a column of a list whose rows name the employee and not the company: the statement that reads
 * the rows answers for all of them, so the gate asks nothing more for each (standingWhere). */
export function administersEmploymentSql(ctx:SessionContext,employmentId:SQL):SQL<boolean>{
 const administers=administersCompanySql(ctx,sql`(select listed.company_id from public.employment listed where listed.id=${employmentId})`);
 return typeof administers==='boolean'?sql<boolean>`${sql.raw(String(administers))}`:sql<boolean>`${administers}`;
}
/** administersCompanySql as a query condition: the rows of the employees whose HR the caller is. */
export function administersCompanyWhere(ctx:SessionContext,company:SQL):SQL|undefined{
 const administers=administersCompanySql(ctx,company);
 return administers===true?undefined:administers===false?sql`false`:administers;
}
/** The companies a statement reads once for every section; null where the answer is a constant. */
export const callerAdministeredCompaniesSql=(ctx:SessionContext):SQL|null=>adminReach(ctx)==='companies'?administeredCompanyIdsSql:null;
/** The caller's own employments visible under the caller's row-level security: the one set every "is this employment
 * the caller's person" test below reads (assertCanDecide's subject lookup, the administrative manager's person). A
 * statement reads it once (core/account-task-bundle.ts passes it to every section as `caller.own`); without it each test
 * reads the employment row itself, as before. Membership in this set is exactly that row test: the same rows, the same
 * policy, the same person comparison. */
export function callerOwnEmploymentIdsSql(ctx:SessionContext):SQL{
 const person=ctx.personId??null;
 return person!=null?sql`array(select caller_own.id from public.employment caller_own where caller_own.person_id::text=${person}::text)`:sql`array[]::uuid[]`;
}
/** Whether `employment` is one of the caller's own (see callerOwnEmploymentIdsSql), never null. */
export function isCallerOwnEmploymentSql(ctx:SessionContext,employment:SQL,caller?:TaskCallerSql):SQL{
 const person=ctx.personId??null;
 if(person==null)return sql`false`;
 return caller?sql`coalesce(${employment}=any(${caller.own}),false)`
  :sql`exists(select 1 from public.employment caller_person where caller_person.id=${employment} and caller_person.person_id::text=${person}::text)`;
}
/** assertCanDecide's self ban: the RLS-visible subject row belongs to ctx.personId (never where a super_admin role counts). */
export function decideSelfSql(ctx:SessionContext,subject:SQL,administers:AdministersSql,caller?:TaskCallerSql):SQL{
 const person=ctx.personId??null,superAdmin=(ctx.roles??[]).includes('super_admin');
 if(person==null||superAdmin&&administers===true)return sql`false`;
 const mine=caller?isCallerOwnEmploymentSql(ctx,subject,caller)
  :sql`exists(select 1 from public.employment decide_self where decide_self.id=${subject} and decide_self.person_id::text=${person}::text)`;
 return superAdmin&&administers!==false?sql`(${mine} and not ${administers})`:mine;
}
const currentAdministrativeManagerSql=(subject:SQL,person:string,caller?:TaskCallerSql)=>caller?sql`exists(select 1 from public.reporting_line decide_line
 where decide_line.subordinate_employment_id=${subject} and decide_line.line_type='administrative'
  and decide_line.valid_from<=current_date and (decide_line.valid_to is null or decide_line.valid_to>current_date)
  and decide_line.superseded_at is null and decide_line.manager_employment_id=any(${caller.own}))`:sql`exists(select 1 from public.reporting_line decide_line
 join public.employment decide_manager on decide_manager.id=decide_line.manager_employment_id
 where decide_line.subordinate_employment_id=${subject} and decide_line.line_type='administrative'
  and decide_line.valid_from<=current_date and (decide_line.valid_to is null or decide_line.valid_to>current_date)
  and decide_line.superseded_at is null and decide_manager.person_id=${person}::uuid)`;
/** One subject's decision after the self ban: an HR role that counts here, otherwise the caller's own authority. The CASE
 * keeps the delegation functions from running for a subject the role already covers. */
function decisionSql(self:SQL,administers:AdministersSql,own:SQL|null):SQL{
 if(administers===true)return sql`(not ${self})`;
 if(administers===false)return own?sql`(not ${self} and ${own})`:sql`false`;
 return sql`(not ${self} and case when ${administers} then true else ${own??sql`false`} end)`;
}
/** assertCanDecide as a boolean: true where the guard returns, false where it throws one of its two refusals.
 * `administers`: administersCompanySql for the subject's company, or false to ask without the HR role, as the guard is
 * asked with NO_ADMIN_STANDING. `self`: the subject's decideSelfSql, when the caller has already read it for this subject. */
export function canDecideSql(ctx:SessionContext,subject:SQL,administers:AdministersSql,scope?:{module:string|SQL;taskType:string|SQL},self?:SQL,caller?:TaskCallerSql):SQL{
 const person=ctx.personId??null;
 return decisionSql(self??decideSelfSql(ctx,subject,administers,caller),administers,person?sql`(${currentAdministrativeManagerSql(subject,person,caller)}
  or coalesce(app.can_decide_via_delegation(${subject},${scope?.module??null}::text,${scope?.taskType??null}::text),false))`:null);
}
/** decisionEmploymentAuthorityTx's `allowed` membership for one subject. The delegated set is one InitPlan per statement. */
export function decisionEmploymentAuthoritySql(ctx:SessionContext,subject:SQL,administers:AdministersSql,scope?:{module:string;taskType:string},caller?:TaskCallerSql):SQL{
 const person=ctx.personId??null;
 return decisionSql(decideSelfSql(ctx,subject,administers,caller),administers,person?sql`(${currentAdministrativeManagerSql(subject,person,caller)}
  or ${subject}=any(cast((select app.delegated_subject_ids(${scope?.module??null}::text,${scope?.taskType??null}::text)) as uuid[])))`:null);
}

/** Current authority for a bounded batch of read-only task subjects. */
export async function decisionEmploymentAuthorityTx(
 tx:Tx,ctx:SessionContext,employmentIds:readonly string[],scope?:{module:string;taskType:string},
):Promise<{allowed:Set<string>;self:Set<string>}>{
 const allowed=new Set<string>(),self=new Set<string>(),ids=[...new Set(employmentIds)];
 for(let offset=0;offset<ids.length;offset+=1000){
  const chunk=ids.slice(offset,offset+1000);
  const subjects=await tx.select({id:employment.id,personId:employment.personId}).from(employment).where(inArray(employment.id,chunk));
  const standing=await adminStandingsTx(tx,ctx,chunk);
  if(ctx.personId!=null)for(const subject of subjects)if(subject.personId===ctx.personId&&!standing(subject.id).superAdmin)self.add(subject.id);
  const candidates=chunk.filter(id=>{if(self.has(id))return false;if(!standing(id).admin)return true;allowed.add(id);return false;});
  if(!candidates.length||!ctx.personId)continue;
  // Identical current administrative-manager predicates to the scalar command guard.
  const managers=await tx.selectDistinct({id:reportingLine.subordinateEmploymentId}).from(reportingLine)
   .innerJoin(employment,eq(employment.id,reportingLine.managerEmploymentId)).where(and(
    inArray(reportingLine.subordinateEmploymentId,candidates),eq(reportingLine.lineType,'administrative'),
    lte(reportingLine.validFrom,sql`current_date`),or(isNull(reportingLine.validTo),sql`${reportingLine.validTo}>current_date`),
    isNull(reportingLine.supersededAt),eq(employment.personId,ctx.personId),
   ));
  managers.forEach(row=>allowed.add(row.id));
  const delegated=candidates.filter(id=>!allowed.has(id));if(!delegated.length)continue;
  // The native set used by Claim RLS evaluates the same current direct-manager,
  // one-hop and module/organisation predicates as the scalar command owner.
  const rows=await tx.execute<{id:string}>(sql`select subject.id
   from unnest(app.delegated_subject_ids(${scope?.module??null},${scope?.taskType??null})) as subject(id)
   where subject.id=any(array[${sql.join(delegated.map(id=>sql`${id}::uuid`),sql`,`)}]::uuid[])`);
  for(const row of rows)allowed.add(row.id);
 }
 return {allowed,self};
}

/**
 * R51 (baf56348) — org-scope filter for the DELEGATE-facing pending lists (leave / attendance corrections /
 * claims). RLS row visibility deliberately stays unchanged (the 1-arg visibility form is untouched — 0230's
 * precedent of authority being narrower than visibility), so a delegation-routed row is still READABLE; this
 * app-level predicate keeps it OUT of the approver's to-do list when the subject sits outside the
 * delegation's org coverage, so the stand-in is never teased with items they cannot act on. Rows the caller
 * can see in their OWN right (self / admin downline / an admin role that covers them) always pass. The decide-time guard
 * remains the backstop for a raced decide.
 */
export async function filterDelegationOrgScopeTx<T>(
  tx: Tx,
  ctx: SessionContext,
  rows: T[],
  subjectOf: (row: T) => string,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const standing = await adminStandingsTx(tx, ctx, rows.map(subjectOf));
  const ids = [...new Set(rows.map(subjectOf))].filter((id) => !standing(id).admin);
  if (ids.length === 0) return rows;
  // One round trip; each id bound as its own parameter (VALUES list — no array-binding dependency).
  const res = await tx.execute(sql`
    SELECT s.id AS id,
           app.can_see_employment(s.id) AS visible,
           app.can_decide_via_delegation(s.id, NULL, NULL) AS del_ok
    FROM (VALUES ${sql.join(ids.map((i) => sql`(${i}::uuid)`), sql`, `)}) AS s(id)
  `);
  const allowed = new Set(
    (res as unknown as { id: string; visible: boolean; del_ok: boolean }[])
      .filter((r) => r.visible || r.del_ok)
      .map((r) => r.id),
  );
  return rows.filter((r) => standing(subjectOf(r)).admin || allowed.has(subjectOf(r)));
}
