/** Review lifecycle and access administration. These projections never load the pay roster. */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { appUser, assignment, businessUnit, company, employment, person, position, rewardMember, rewardUnit } from '../../db/schema';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { withRewardsTenant } from '../../core/module-gate';
import { actorDisplayNamesTx, storedUuidsIn } from '../../core/actor-display-names';
import { rewardRoles, type RewardRole } from './model';
import { activeRewardLogin, rewardGroupRoleHoldersTx, rewardRequiredRoles, rewardRoleLabels, rewardUnitCoverage, wholeGroupCoverageTx, type RewardGroupRoleHolder } from './coverage';
export type RewardMaintenanceCode = 'scope' | 'changed' | 'locked' | 'account' | 'lastGr' | 'lastRequired' | 'membership' | 'preview' | 'confirmation' | 'used' | 'missing' | 'checker' | 'reason' | 'proxy' | 'dates' | 'self' | 'wholeGroupOnly' | 'managedElsewhere';
const errorMessages: Record<RewardMaintenanceCode, string> = { managedElsewhere: 'This access comes from Organisation & route or the Access user table; change it there.', wholeGroupOnly: 'Group Rewards covers the whole group. Grant it for the whole group instead of one review.', self: 'You cannot add or widen your own Rewards access. Ask another Rewards administrator.', checker: 'An independent eligible Group Rewards reviewer must decide this request.', reason: 'Give a reason of at least 10 characters.', proxy: 'Choose an existing holder of this role to cover, with an end date.', dates: 'Choose a valid access date range.', scope: 'Rewards access authority for this review is required.', changed: 'This review changed in another session. Reload before saving.', locked: 'Return the unit to draft before changing its approved inputs.', account: 'Choose an active existing login account in this tenant.', lastGr: 'Keep at least one active Group Rewards reviewer assigned.', lastRequired: 'Keep at least one active person in every required approval role; replace them in one edit.', membership: 'The selected membership changed. Reload before saving.', preview: 'Access or account eligibility changed. Preview it again before saving.', confirmation: 'Confirm the exact review before deleting.', used: 'This review is in use and its history must be retained.', missing: 'Reward unit not found or access has been removed.' };
export class RewardMaintenanceError extends Error {
    constructor(readonly code: RewardMaintenanceCode, readonly role?: RewardRole) { super(code === 'lastRequired' && role ? `Keep at least one active ${rewardRoleLabels[role]} assigned; replace them in one edit.` : errorMessages[code]); this.name = 'RewardMaintenanceError'; }
}
const uuid = z.uuid();
const memberSchema = z.object({ userId: uuid, role: z.enum(rewardRoles), validFrom:z.iso.date().optional(),validTo:z.iso.date().nullable().optional(),coversUserId:uuid.nullable().optional(),restoreReason:z.string().trim().min(10).max(2000).optional(),restoreFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict()
 .refine(m=>!m.validTo||!m.validFrom||m.validTo>=m.validFrom,'Choose a valid access date range.')
 .refine(m=>!m.coversUserId||(m.coversUserId!==m.userId&&!!m.validTo),'A proxy needs another holder and an end date.');
export const rewardAccessChangeSchema = z.object({ unitId: uuid, revision: z.number().int().positive(), before: memberSchema.nullable(), after: memberSchema.nullable(), reason:z.string().trim().min(10).max(2000).optional() }).strict().refine(v => v.before || v.after);
export type RewardAccessChange = z.infer<typeof rewardAccessChangeSchema>;
async function admin(tx: Tx, companyId: string) {
    const [r] = await tx.execute<{
        ok: boolean;
    }>(sql `select app.reward_admin(${companyId}::uuid) as ok`);
    if (!r?.ok)
        throw new RewardMaintenanceError('scope');
}
type MaintenanceUnit=Pick<typeof rewardUnit.$inferSelect,'id'|'tenantId'|'companyId'|'businessUnitId'|'cycleId'|'kind'|'status'|'revision'|'deletedAt'>;
const maintenanceColumns=sql`id,tenant_id as "tenantId",company_id as "companyId",business_unit_id as "businessUnitId",cycle_id as "cycleId",kind,status,revision,deleted_at as "deletedAt"`;
async function adminUnit(tx: Tx, id: string, revision?: number, lock = false) {
    uuid.parse(id);
    if(lock)await tx.execute(sql`select app.reward_access_lock_unit(${id}::uuid)`);
    const [unit]=await tx.execute<MaintenanceUnit>(sql`select ${maintenanceColumns} from app.reward_maintenance_units(${id}::uuid,true)`);
    if (!unit || unit.deletedAt)
        throw new RewardMaintenanceError('missing');
    await admin(tx, unit.companyId);
    if (revision !== undefined && unit.revision !== revision)
        throw new RewardMaintenanceError('changed');
    if (revision !== undefined && unit.status !== 'draft')
        throw new RewardMaintenanceError('locked');
    return unit;
}
// General person RLS has a legacy any-admin read arm. Candidate names and new grants instead
// use the canonical workforce read policy, which retains group-wide unassigned-person access.
const visibleCandidate = sql<boolean> `app.access_workforce_person(${person.id}, 'workforce.view')`;
// Board 5785648f: Business Units show by name, falling back to their code (never the short label).
const buName = sql<string> `coalesce(nullif(trim(${businessUnit.name}),''),${businessUnit.code})`;
// Same rule as app.login_blocked_on: an employment counts until its earliest end date, unless suspended.
const activeEmployment = (today: string) => and(isNull(employment.blacklistedAt), sql `(least(${employment.resignationDate},${employment.lastWorkingDate},${employment.terminatedOn}) is null or ${today}::date <= least(${employment.resignationDate},${employment.lastWorkingDate},${employment.terminatedOn}))`);
/** 68c84963 — identification facts from the earliest-hired active employment and its assignment current on
 *  `today` (Kuala Lumpur HR date). Employment/assignment RLS applies as for any People read; never pay. */
async function workforceFacts(tx: Tx, personIds: string[], today: string) {
    const facts = new Map<string, { employeeCode: string | null; jobTitle: string | null; companyName: string | null; businessUnitName: string | null }>();
    if (!personIds.length)
        return facts;
    const rows = await tx.select({ personId: employment.personId, employeeCode: employment.employeeCode, jobTitle: position.title, companyName: company.legalName, businessUnitName: buName }).from(employment).innerJoin(company, eq(company.id, employment.companyId)).leftJoin(assignment, and(eq(assignment.employmentId, employment.id), isNull(assignment.supersededAt), lte(assignment.validFrom, today), or(isNull(assignment.validTo), gte(assignment.validTo, today)))).leftJoin(position, eq(position.id, assignment.positionId)).leftJoin(businessUnit, eq(businessUnit.id, assignment.businessUnitId)).where(and(inArray(employment.personId, [...new Set(personIds)]), activeEmployment(today))).orderBy(asc(employment.personId), asc(employment.hiredOn), asc(employment.id), desc(assignment.validFrom));
    for (const { personId, ...row } of rows)
        if (!facts.has(personId))
            facts.set(personId, row);
    return facts;
}
const noFacts = { employeeCode: null, jobTitle: null, companyName: null, businessUnitName: null };
const pairKey = (m: {
    userId: string;
    role: string;
}) => `${m.userId}:${m.role}`;
type AccessRow = {
    id: string;
    userId: string;
    role: RewardRole;
    validFrom?:string;validTo?:string|null;coversUserId?:string|null;source?:string;
};
async function accessState(tx: Tx, unitId: string, revision: number, lock: boolean) {
    uuid.parse(unitId);
    if(lock)await tx.execute(sql`select app.reward_access_lock_unit(${unitId}::uuid)`);
    const [unit]=await tx.execute<MaintenanceUnit>(sql`select ${maintenanceColumns} from app.reward_maintenance_units(${unitId}::uuid,false)`);
    if(!unit)throw new RewardMaintenanceError('missing');
    const [scope]=await tx.execute<{ok:boolean}>(sql`select app.reward_access_scope(${unit.id}::uuid) as ok`);
    if(!scope?.ok)throw new RewardMaintenanceError('scope');
    if(unit.revision!==revision)throw new RewardMaintenanceError('changed');
    if(unit.status!=='draft')throw new RewardMaintenanceError('locked');
    const current: AccessRow[] = await tx.select({ id: rewardMember.id, userId: rewardMember.userId, role: rewardMember.role,validFrom:rewardMember.validFrom,validTo:rewardMember.validTo,coversUserId:rewardMember.coversUserId,source:rewardMember.source }).from(rewardMember).where(eq(rewardMember.unitId, unit.id)).orderBy(asc(rewardMember.userId), asc(rewardMember.role));
    return { unit, current };
}
/** One change against a unit's membership as it stands (a batch passes its accumulating state). */
async function applyAccess(tx: Tx, ctx: SessionContext, unit: MaintenanceUnit, current: AccessRow[], input: RewardAccessChange) {
    const [allowed]=await tx.execute<{ok:boolean}>(sql`select app.reward_access_change_allowed(${JSON.stringify(input)}::jsonb) as ok`);
    if(!allowed?.ok)throw new RewardMaintenanceError('scope');
    if (input.before && !current.some(m => pairKey(m) === pairKey(input.before!)))
        throw new RewardMaintenanceError('membership');
    // b47378d2: rows projected from Organisation & route or a scope grant are changed there, never here.
    if ([input.before, input.after].some(m => m && current.some(row => pairKey(row) === pairKey(m) && (row.source ?? 'access') !== 'access')))
        throw new RewardMaintenanceError('managedElsewhere');
    const next = current.filter(m => !input.before || pairKey(m) !== pairKey(input.before));
    // Board 5785648f: Group Rewards is a whole-group role (reward_group_role_grant). It can no longer be added to or kept
    // on a single review; an existing per-review seat (old set-up) may only be removed.
    if (input.after?.role === 'gr')
        throw new RewardMaintenanceError('wholeGroupOnly');
    if (input.after) {
        // Do not add account/person tuple SHARE locks: legacy archival takes its tuple before
        // its access-barrier row trigger. The barrier above serializes supported account,
        // employment and permission writers without reversing that lock order.
        const [account]=await tx.execute<{id:string}>(sql`select id from app.reward_access_directory(ARRAY[${unit.id}::uuid]) where id=${input.after.userId}::uuid`);
        if (!account)
            throw new RewardMaintenanceError('account');
        if(input.after.coversUserId&&!current.some(m=>m.userId===input.after!.coversUserId&&m.role===input.after!.role))throw new RewardMaintenanceError('proxy');
        if(input.after.restoreReason&&!input.after.restoreFingerprint){
          if(!input.before||pairKey(input.before)!==pairKey(input.after))throw new RewardMaintenanceError('membership');
          const [gr]=await tx.execute<{ok:boolean}>(sql`select 'gr' in (select app.reward_roles(${unit.id}::uuid)) as ok`);
          if(!gr?.ok)throw new RewardMaintenanceError('scope');
        }
        if (next.some(m => pairKey(m) === pairKey(input.after!)))
            throw new RewardMaintenanceError('membership');
        next.push({ id: '', ...input.after });
    }
    // cd72f915: Group Rewards must always stay covered (as before); any other required seat may not lose its
    // last active holder. Coverage is judged on the next state, so a replacement in one edit passes.
    const required = rewardRequiredRoles(unit);
    const today=todayInKualaLumpur();
    const eligibilityKey=(m:AccessRow)=>JSON.stringify({userId:m.userId,role:m.role,validFrom:m.validFrom??today,validTo:m.validTo??null,coversUserId:m.coversUserId??null});
    const candidates=[...new Map([...current,...next].filter(member=>(!member.validFrom||member.validFrom<=today)&&(!member.validTo||today<=member.validTo)).map(member=>[eligibilityKey(member),{key:eligibilityKey(member),member_id:member.id||current.find(row=>pairKey(row)===pairKey(member))?.id||null,user_id:member.userId,role:member.role,restoring:!!input.after?.restoreReason&&pairKey(input.after)===pairKey(member)}])).values()];
    const eligible=candidates.length?await tx.execute<{key:string}>(sql`select candidate.key from jsonb_to_recordset(${JSON.stringify(candidates)}::jsonb) as candidate(key text,member_id uuid,user_id uuid,role text,restoring boolean) where candidate.restoring or (candidate.member_id is not null and app.reward_member_eligible(candidate.member_id)) or app.reward_access_candidate_eligible(${unit.id}::uuid,candidate.user_id,candidate.role) order by candidate.key`):[];
    const active=eligible.map(member=>member.key);
    // Board 5785648f: an active, eligible whole-group Group Rewards / CTRO / EC grant covers its role on every review, so
    // a per-review seat may go while the whole-group holder remains (the database guard in reward_access_request_apply
    // already accepts the same coverage).
    const group = new Set((await wholeGroupCoverageTx(tx, unit.id)).map(row => row.role));
    const covered = (rows: AccessRow[], role: RewardRole) => group.has(role) || rows.some(m => m.role === role && active.includes(eligibilityKey(m)));
    if (!covered(next, 'gr'))
        throw new RewardMaintenanceError('lastGr');
    const lost = required.find(role => covered(current, role) && !covered(next, role));
    if (lost)
        throw new RewardMaintenanceError('lastRequired', lost);
    return { next, active };
}
async function prepareAccess(tx: Tx, ctx: SessionContext, input: RewardAccessChange, lock = false) {
    // Access/eligibility writers share this barrier. Join before review locks and authority reads,
    // so an in-flight employment suspension or scope revocation cannot pass stale eligibility.
    if (lock)
        await tx.execute(sql `select app.access_configuration_write_lock()`);
    const { unit, current } = await accessState(tx, input.unitId, input.revision, lock);
    const { next, active } = await applyAccess(tx, ctx, unit, current, input);
    const [authority]=await tx.execute<{basis:string|null}>(sql`select app.reward_access_exemption(${unit.id}::uuid) as basis`);
    const digest = createHash('sha256').update(JSON.stringify({ actor: ctx.userId, tenant: ctx.tenantId, input, current, active, authority })).digest('hex');
    return { unit, current, next, digest, pending:!authority?.basis };
}
export async function previewRewardAccessChange(ctx: SessionContext, raw: unknown) { const input = rewardAccessChangeSchema.parse(raw); return withRewardsTenant(ctx, async (tx) => { const p = await prepareAccess(tx, ctx, input); return { ...input, digest: p.digest, pending:p.pending }; }); }
async function storeAccessRequest(tx:Tx,changes:RewardAccessChange[],reason:string,ctx?:SessionContext){
 const clean=changes.map(({reason:_,...change})=>change);
 let row:{id:string};
 try{[row]=await tx.execute<{id:string}>(sql`select app.reward_access_request_create(${JSON.stringify(clean)}::jsonb,${reason}) as id`);}
 catch(error){
  // Board 60f1fdcd: the database refuses an immediate change that adds or widens the editor's own access.
  const cause=(error as {cause?:{message?:string}}).cause?.message??(error as Error).message;
  if(/cannot add or widen your own Rewards access/.test(String(cause)))throw new RewardMaintenanceError('self');
  throw error;
 }
 const [request]=await tx.execute<{status:string;changes:unknown}>(sql`select status,changes from reward_access_request where id=${row.id}::uuid`);
 if(ctx&&request.status==='applied_no_second_approval')await recordAccessChangeTx(tx,ctx,row.id,clean,reason,storedUuidsIn([request.changes]));
 return {requestId:row.id,pending:request.status==='pending',status:request.status};
}
/** One change-log row and notice for an access change applied without a second approval. Removing access is the
 * high-impact case; the editor reviewed it through the access preview digest before saving. */
async function recordAccessChangeTx(tx:Tx,ctx:SessionContext,requestId:string,changes:Omit<RewardAccessChange,'reason'>[],reason:string,storedUserIds:readonly string[]){
 const {recordRewardConfigChangeTx,rewardConfigSummary}=await import('./config-change');
 const unitIds=[...new Set(changes.map(c=>c.unitId))];
 const units=await tx.execute<{id:string;companyId:string;label:string;status:string}>(sql`select u.id,u.company_id as "companyId",coalesce(c.legal_name,'Review')||' '||coalesce(u.policy->>'year','') as label,u.status from reward_unit u left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id where u.tenant_id=${ctx.tenantId}::uuid and u.id=any(ARRAY[${sql.join(unitIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`);
 const userIds=[...new Set(changes.flatMap(c=>[c.before?.userId,c.after?.userId].filter((id):id is string=>!!id)))];
 // Board 0bf0b3f9 follow-up: the snapshot is kept for readers in other companies, so it stores names, never login ids.
 // Only ids of the request row the database just stored and applied are named (names-only app.actor_display_names,
 // 10360), so a scoped writer's out-of-scope seat holder is named rather than left as a raw id.
 const stored=new Set(storedUserIds),names=await actorDisplayNamesTx(tx,userIds.filter(id=>stored.has(id.toLowerCase())));
 const seat=(m:{userId:string;role:RewardRole}|null|undefined)=>m?`${names.get(m.userId.toLowerCase())??'User'} · ${rewardRoleLabels[m.role]}`:null;
 const unitLabel=new Map(units.map(u=>[u.id,u.label]));
 const removed=changes.filter(c=>c.before&&(!c.after||c.before.userId!==c.after.userId||c.before.role!==c.after.role));
 const summary=rewardConfigSummary({area:'access',itemLabel:units.length===1?`Rewards access · ${units[0].label}`:`Rewards access · ${units.length} reviews`,
  lines:changes.map((c,i)=>({key:`${unitLabel.get(c.unitId)??c.unitId}:${i}`,label:unitLabel.get(c.unitId)??c.unitId,before:seat(c.before),after:seat(c.after)})),
  affected:removed.length?units.filter(u=>removed.some(c=>c.unitId===u.id)).map(u=>({reviewId:u.id,label:u.label,stage:u.status,consequence:'access-removed' as const})):[],
  highImpact:removed.length?['remove-access']:[]});
 await recordRewardConfigChangeTx(tx,ctx,{area:'access',action:'applied',itemId:requestId,itemLabel:summary.itemLabel,companyIds:units.map(u=>u.companyId),versionRef:null,reason,summary});
}
/** The database selects immediate application or one independent GR decision for the whole request. */
export async function saveRewardAccessChange(ctx: SessionContext, raw: unknown, digest: string) {
 const input=rewardAccessChangeSchema.parse(raw);z.string().regex(/^[a-f0-9]{64}$/).parse(digest);
 return withRewardsTenant(ctx,async tx=>{const p=await prepareAccess(tx,ctx,input,true);if(p.digest!==digest)throw new RewardMaintenanceError('preview');return storeAccessRequest(tx,[input],accessReason(input.reason),ctx);});
}
/** Legacy forms propose through the same request owner; they cannot bypass the second person. */
export async function changeRewardMember(ctx:SessionContext,unitId:string,revision:number,userId:string,role:RewardRole,remove=false){
 const input=rewardAccessChangeSchema.parse({unitId,revision,before:remove?{userId,role}:null,after:remove?null:{userId,role}});
 return withRewardsTenant(ctx,async tx=>{await prepareAccess(tx,ctx,input,true);return storeAccessRequest(tx,[input],'Legacy Rewards access assignment maintenance');});
}
/** f38e5d8e — many exact per-review changes saved as one all-or-nothing unit. A batch is a self-contained value
 *  (changes + preview digest), so a later request/approval layer can hold and enact one batch as one request. */
export const rewardAccessBatchSchema = z.object({ changes: z.array(rewardAccessChangeSchema).min(1).max(500), reason:z.string().trim().min(10).max(2000).optional() }).strict();
export type RewardAccessBatch = z.infer<typeof rewardAccessBatchSchema>;
async function prepareAccessBatch(tx: Tx, ctx: SessionContext, batch: RewardAccessBatch, lock = false) {
    // One barrier for the whole batch, then each review locked once in id order: no lock-order inversion
    // against another batch or a single-change writer.
    if (lock)
        await tx.execute(sql `select app.access_configuration_write_lock()`);
    const revisions = new Map<string, number>();
    for (const c of batch.changes) {
        if ((revisions.get(c.unitId) ?? c.revision) !== c.revision)
            throw new RewardMaintenanceError('changed');
        revisions.set(c.unitId, c.revision);
    }
    const states = new Map<string, Awaited<ReturnType<typeof accessState>> & { rows: AccessRow[] }>();
    for (const unitId of [...revisions.keys()].sort()) {
        const state = await accessState(tx, unitId, revisions.get(unitId)!, lock);
        states.set(unitId, { ...state, rows: state.current });
    }
    // Pure additions first, so a removal later in the batch is judged with its replacement already in place.
    const ordered = [...batch.changes.filter(c => !c.before), ...batch.changes.filter(c => c.before)];
    const applied: RewardAccessChange[] = [], alreadyPresent: RewardAccessChange[] = [], active: string[][] = [];
    for (const change of ordered) {
        const state = states.get(change.unitId)!;
        // Repeating a grant that is already in place is reported, not refused, so a cycle-wide grant can be rerun.
        if (!change.before && change.after && state.rows.some(m => pairKey(m) === pairKey(change.after!))) {
            alreadyPresent.push(change);
            continue;
        }
        const result = await applyAccess(tx, ctx, state.unit, state.rows, change);
        state.rows = result.next;
        applied.push(change);
        active.push(result.active);
    }
    const authority=await tx.execute<{unit_id:string;basis:string|null}>(sql`select k as unit_id,app.reward_access_exemption(k) as basis from unnest(${`{${[...states.keys()].join(',')}}`}::uuid[]) k order by k`);
    const pending=authority.some(a=>!a.basis);
    const digest = createHash('sha256').update(JSON.stringify({ actor: ctx.userId, tenant: ctx.tenantId, batch: batch.changes, reason:batch.reason, current: [...states.values()].map(x => x.current), active,authority })).digest('hex');
    return { states, applied, alreadyPresent, digest,pending };
}
export async function previewRewardAccessBatch(ctx: SessionContext, raw: unknown) {
    const batch = rewardAccessBatchSchema.parse(raw);
    return withRewardsTenant(ctx, async (tx) => { const p = await prepareAccessBatch(tx, ctx, batch); return { changes: p.applied, alreadyPresent: p.alreadyPresent, digest: p.digest,pending:p.pending }; });
}
export async function saveRewardAccessBatch(ctx: SessionContext, raw: unknown, digest: string) {
 const batch=rewardAccessBatchSchema.parse(raw);z.string().regex(/^[a-f0-9]{64}$/).parse(digest);
 return withRewardsTenant(ctx,async tx=>{
  const p=await prepareAccessBatch(tx,ctx,batch,true);if(p.digest!==digest)throw new RewardMaintenanceError('preview');
  const stored=p.applied.length?await storeAccessRequest(tx,p.applied,accessReason(batch.reason),ctx):{requestId:null,pending:false as const};
  return {...stored,batchId:stored.requestId,reviews:new Set(p.applied.map(c=>c.unitId)).size,applied:p.applied.length,alreadyPresent:p.alreadyPresent.length};
 });
}
function accessReason(value:unknown):string{if(typeof value!=='string'||value.trim().length<10||value.trim().length>2000)throw new RewardMaintenanceError('reason');return value.trim();}
export type RewardAccessRequest={id:string;changes:RewardAccessChange[];requestedBy:string;requestedName:string|null;requestedAt:string;status:'pending'|'approved'|'rejected'|'lapsed'|'applied_no_second_approval';canDecide:boolean;decidedBy?:string|null;decidedAt:string|null;reason:string|null;requestReason?:string|null;exemptionBasis?:Record<string,string>|null};
export async function rewardAccessRequests(ctx:SessionContext,options:{audit?:boolean}={}):Promise<RewardAccessRequest[]>{
 return withRewardsTenant(ctx,async tx=>{
  // b47378d2: a page read never writes. The nightly pass lapses stale requests (scripts/review-sweep.ts,
  // app.reward_access_lapse_sweep); until then a pending request whose review or people changed reads as lapsed and
  // cannot be decided (the decision re-checks it as well).
  const rows=await tx.execute<{id:string;changes:RewardAccessChange[];requested_by:string;requested_at:string;requested_name:string|null;status:RewardAccessRequest['status'];decided_by:string|null;decided_at:string|null;reason:string|null;request_reason:string|null;exemption_basis:Record<string,string>|null;can_decide:boolean}>(sql`select q.id,q.changes,q.requested_by,q.requested_at::text,app.reward_access_request_actor_name(q.id,q.requested_by) as requested_name,
   case when x.stale then 'lapsed' else q.status end as status,q.decided_by,q.decided_at::text,case when x.stale then 'Review or access changed' else q.reason end as reason,
   q.request_reason,q.exemption_basis,not x.stale and app.reward_access_request_can_decide(q.id) as can_decide
   from reward_access_request q cross join lateral (select q.status='pending' and app.reward_access_request_stale(q.id) as stale) x
   order by q.requested_at desc,q.id limit ${options.audit?10001:500}`);
  if(options.audit&&rows.length>10000)throw new Error('Narrow the audit period before exporting more than 10000 requests.');
  return rows.map(q=>({id:q.id,changes:q.changes,requestedBy:q.requested_by,requestedName:q.requested_name,requestedAt:q.requested_at,status:q.status,decidedBy:q.decided_by,decidedAt:q.decided_at,reason:q.reason,requestReason:q.request_reason,exemptionBasis:q.exemption_basis,canDecide:q.can_decide}));
 });
}
export async function decideRewardAccessRequest(ctx:SessionContext,requestId:string,approve:boolean,reason=''){
 uuid.parse(requestId);z.boolean().parse(approve);reason=z.string().trim().max(2000).parse(reason);if(!approve&&reason.trim().length<10)throw new RewardMaintenanceError('reason');
 return withRewardsTenant(ctx,async tx=>{
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  const [q]=await tx.execute<{changes:RewardAccessChange[];requested_by:string;status:string;can_decide:boolean;stale:boolean}>(sql`select changes,requested_by,status,app.reward_access_request_can_decide(id) as can_decide,
   status='pending' and app.reward_access_request_stale(id) as stale from reward_access_request where id=${requestId}::uuid`);
  if(!q)throw new RewardMaintenanceError('scope');
  // b47378d2: a stale request reads as lapsed until the nightly pass records it. Someone who may decide it records the
  // lapse now (app.reward_access_request_decide answers 'lapsed'); anyone else is told it changed.
  if(q.status!=='pending'||(q.stale&&!q.can_decide))throw new RewardMaintenanceError('changed');
  if(!q.can_decide)throw new RewardMaintenanceError('checker');
  const [result]=await tx.execute<{status:'approved'|'rejected'|'lapsed'}>(sql`select app.reward_access_request_decide(${requestId}::uuid,${approve},${reason}) as status`);
  return result;
 });
}
/** The Rewards membership scope can cross the user's Personnel company selector. This only returns access-admin scope. */
export async function rewardAccessCompanies(ctx:SessionContext){return withRewardsTenant(ctx,tx=>tx.selectDistinct({id:company.id}).from(sql`app.reward_maintenance_units(NULL::uuid,false) as reward_unit`).innerJoin(company,eq(company.id,rewardUnit.companyId)).where(and(isNull(rewardUnit.deletedAt),sql`app.reward_access_scope(${rewardUnit.id})`)));}
/** BU CEO seat suggestion: business_unit.head_employment_id → employment.person_id → that person's own active login.
 *  Never matched by email; an ambiguous person (several logins) gets no suggestion. Suggestions are never applied. */
async function buHeadSuggestions(tx: Tx, ctx: SessionContext, unitIds: string[]) {
    if (!unitIds.length)
        return [];
    const rows = await tx.select({ unitId: sql<string>`${rewardUnit.id}`, userId: appUser.id }).from(sql`app.reward_maintenance_units(NULL::uuid,false) as reward_unit`).innerJoin(businessUnit, eq(businessUnit.id, rewardUnit.businessUnitId)).innerJoin(employment, eq(employment.id, businessUnit.headEmploymentId)).innerJoin(appUser, and(eq(appUser.personId, employment.personId), eq(appUser.tenantId, ctx.tenantId), activeRewardLogin())).innerJoin(person, and(eq(person.id, appUser.personId), visibleCandidate)).where(inArray(rewardUnit.id, unitIds)).orderBy(asc(rewardUnit.id), asc(appUser.id));
    return unitIds.flatMap(unitId => { const mine = rows.filter(r => r.unitId === unitId); return mine.length === 1 ? [mine[0]] : []; });
}
const copySchema = z.object({ fromCycleId: uuid, toCycleId: uuid, companyIds: z.array(uuid).min(1).max(500) }).strict().refine(v => v.fromCycleId !== v.toCycleId);
export type RewardAccessCopyProposal = { change: RewardAccessChange; suggested: boolean };
/** f38e5d8e — copy access from an earlier annual cycle onto the matching (company, business unit) Draft reviews of
 *  another. Proposes only; the reviewed selection is saved through saveRewardAccessBatch. */
export async function previewRewardAccessCopy(ctx: SessionContext, raw: unknown) {
    const input = copySchema.parse(raw);
    return withRewardsTenant(ctx, async (tx) => {
        const units = await tx.select({ id: sql<string>`${rewardUnit.id}`, companyId: sql<string>`${rewardUnit.companyId}`, businessUnitId: sql<string>`${rewardUnit.businessUnitId}`, cycleId: sql<string>`${rewardUnit.cycleId}`, status: sql<typeof rewardUnit.$inferSelect.status>`${rewardUnit.status}`, revision: sql<number>`${rewardUnit.revision}`, accessMode:sql<string>`case when app.reward_access_manage(${rewardUnit.id}) then 'manage' else 'propose' end`,exemption:sql<string|null>`app.reward_access_exemption(${rewardUnit.id})` }).from(sql`app.reward_maintenance_units(NULL::uuid,false) as reward_unit`).where(and(inArray(rewardUnit.cycleId, [input.fromCycleId, input.toCycleId]), inArray(rewardUnit.companyId, input.companyIds), eq(rewardUnit.kind, 'annual'), isNull(rewardUnit.deletedAt), sql `app.reward_access_scope(${rewardUnit.id})`)).orderBy(asc(rewardUnit.id));
        const key = (u: { companyId: string; businessUnitId: string }) => `${u.companyId}:${u.businessUnitId}`;
        const sources = new Map<string, typeof units[number]>();
        for (const u of units)
            if (u.cycleId === input.fromCycleId && !sources.has(key(u)))
                sources.set(key(u), u);
        const targets = units.filter(u => u.cycleId === input.toCycleId && u.status === 'draft');
        const pairs = targets.flatMap(target => { const source = sources.get(key(target)); return source ? [{ target, source }] : []; });
        const rawMembers = pairs.length || targets.length ? await tx.select({ unitId: rewardMember.unitId, userId: rewardMember.userId, role: rewardMember.role, name: person.fullName, email: person.primaryEmail, visible: sql<boolean> `${person.id} is not null`, active: sql<boolean> `${appUser.archivedAt} is null and not app.login_blocked(${appUser.id})` }).from(rewardMember).innerJoin(appUser, and(eq(appUser.id, rewardMember.userId), eq(appUser.tenantId, rewardMember.tenantId))).leftJoin(person, and(eq(person.id, appUser.personId), visibleCandidate)).where(inArray(rewardMember.unitId, [...pairs.map(x => x.source.id), ...targets.map(x => x.id)])).orderBy(asc(rewardMember.unitId), asc(rewardMember.role), asc(person.fullName), asc(appUser.id)) : [];
        const directory=await tx.execute<{id:string;name:string|null;email:string|null}>(sql`select * from app.reward_access_directory(${`{${units.map(u=>u.id).join(',')}}`}::uuid[])`);
        const members=rawMembers.map(m=>({...m,name:directory.find(u=>u.id===m.userId)?.name??m.name,email:directory.find(u=>u.id===m.userId)?.email??m.email,visible:directory.some(u=>u.id===m.userId)}));
        const proposals: RewardAccessCopyProposal[] = [], alreadyPresent: RewardAccessChange[] = [], skipped: { unitId: string; role: RewardRole; name: string | null; email: string | null }[] = [];
        for (const { target, source } of pairs)
            // Board 5785648f: Group Rewards is whole-group only, so an old per-review Group Rewards seat is never copied.
            for (const m of members.filter(x => x.unitId === source.id && x.role !== 'gr')) {
                const change: RewardAccessChange = { unitId: target.id, revision: target.revision, before: null, after: { userId: m.userId, role: m.role } };
                if (!m.active || !m.visible)
                    skipped.push({ unitId: target.id, role: m.role, name: m.name, email: m.email });
                else if (members.some(x => x.unitId === target.id && x.userId === m.userId && x.role === m.role))
                    alreadyPresent.push(change);
                else
                    proposals.push({ change, suggested: false });
            }
        for (const s of await buHeadSuggestions(tx, ctx, targets.map(x => x.id))) {
            const target = targets.find(x => x.id === s.unitId)!;
            const seated = members.some(x => x.unitId === target.id && x.role === 'bu' && x.active) || proposals.some(x => x.change.unitId === target.id && x.change.after?.role === 'bu');
            if (!seated)
                proposals.push({ change: { unitId: target.id, revision: target.revision, before: null, after: { userId: s.userId, role: 'bu' } }, suggested: true });
        }
        return { proposals, alreadyPresent, skipped, unmatched: targets.filter(t => !sources.has(key(t))).map(t => t.id) };
    });
}
export async function rewardAccessAdministration(ctx: SessionContext, companyIds: string[]) {
    const ids = z.array(uuid).max(500).parse(companyIds);
    return withRewardsTenant(ctx, async (tx) => {
        if (!ids.length)
            return { reviews: [], members: [], users: [], candidates: [], suggestions: [], wholeGroup: [...await rewardGroupRoleHoldersTx(tx)] as RewardGroupRoleHolder[] };
        const reviews=await tx.execute<Pick<MaintenanceUnit,'id'|'companyId'|'businessUnitId'|'cycleId'|'kind'|'status'|'revision'>&{company:string;unit:string;cycle:string;year:number;accessMode:string;exemption:string|null}>(sql`
          select u.id,u.company_id as "companyId",u.company_name as company,u.business_unit_id as "businessUnitId",u.business_unit_name as unit,
           u.cycle_id as "cycleId",u.cycle_name as cycle,u.cycle_year as year,u.kind,u.status,u.revision,
           case when app.reward_access_manage(u.id) then 'manage' else 'propose' end as "accessMode",app.reward_access_exemption(u.id) as exemption
          from app.reward_maintenance_units(NULL::uuid,false) u
          where u.company_id=ANY(${`{${ids.join(',')}}`}::uuid[]) AND app.reward_access_scope(u.id)
          order by u.cycle_year desc,u.cycle_name,u.company_name,u.business_unit_code,u.id`);
        if (!reviews.length)
            return { reviews: [], members: [], users: [], candidates: [], suggestions: [], wholeGroup: [...await rewardGroupRoleHoldersTx(tx)] as RewardGroupRoleHolder[] };
        await tx.execute(sql`select app.reward_access_observe(NULL::uuid)`);
        const coverage = new Map((await rewardUnitCoverage(tx, reviews.map(r => r.id))).map(c => [c.unitId, c]));
        const today = todayInKualaLumpur();
        const memberRows = await tx.select({ id: rewardMember.id, unitId: rewardMember.unitId, userId: rewardMember.userId, role: rewardMember.role,lastChangedAt:sql<string>`coalesce((select max(d.occurred_at)::text from domain_event d where d.tenant_id=${rewardMember.tenantId} and d.aggregate_id=${rewardMember.unitId} and d.event_type='reward-unit.access-changed' and (d.payload->'before'->>'userId'=${rewardMember.userId}::text or d.payload->'after'->>'userId'=${rewardMember.userId}::text)),${rewardMember.createdAt}::text)`,validFrom:rewardMember.validFrom,validTo:rewardMember.validTo,coversUserId:rewardMember.coversUserId,suspension:sql<{reason:string;on:string}|null>`app.reward_member_suspension(${rewardMember.id})`, name: person.fullName, email: person.primaryEmail, personId: person.id, source: rewardMember.source, disabled: sql<boolean> `not app.reward_member_eligible(${rewardMember.id})` }).from(rewardMember).innerJoin(appUser, and(eq(appUser.id, rewardMember.userId), eq(appUser.tenantId, rewardMember.tenantId))).leftJoin(person, and(eq(person.id, appUser.personId), visibleCandidate)).where(inArray(rewardMember.unitId, reviews.map(r => r.id))).orderBy(asc(person.fullName), asc(appUser.id), asc(rewardMember.unitId), asc(rewardMember.role));
        const directory=await tx.execute<{id:string;name:string|null;email:string|null;person_id:string|null}>(sql`select * from app.reward_access_directory(${`{${reviews.map(r=>r.id).join(',')}}`}::uuid[])`);
        const userRows=directory.map(({person_id,...row})=>({...row,personId:person_id}));
        // Active employees of these companies with no login yet: shown, never grantable (prepareAccess refuses).
        const candidateRows = await tx.selectDistinctOn([person.id], { personId: person.id, name: person.fullName, email: person.primaryEmail }).from(employment).innerJoin(person, and(eq(person.id, employment.personId), visibleCandidate)).where(and(inArray(employment.companyId, ids), activeEmployment(today), sql `not exists(select 1 from app_user u where u.person_id=${person.id})`)).orderBy(asc(person.id)).limit(2000);
        const facts = await workforceFacts(tx, [...memberRows, ...userRows, ...candidateRows].flatMap(r => r.personId ? [r.personId] : []), today);
        const withFacts = <T extends { personId: string | null }>({ personId, ...row }: T) => ({ ...row, ...(personId && facts.get(personId) || noFacts) });
        const members = memberRows.map(row=>withFacts({...row,name:directory.find(u=>u.id===row.userId)?.name??row.name,email:directory.find(u=>u.id===row.userId)?.email??row.email})), users = userRows.map(withFacts);
        const candidates = candidateRows.map(withFacts).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
        const suggestions = await buHeadSuggestions(tx, ctx, reviews.filter(r => r.status === 'draft').map(r => r.id));
        // Board 5785648f: whole-group holders (one statement; empty for viewers who do not administer Rewards access).
        const wholeGroup: RewardGroupRoleHolder[] = [...await rewardGroupRoleHoldersTx(tx)];
        return { reviews: reviews.map(r => ({ ...r, coverage: coverage.get(r.id)! })), members, users, candidates, suggestions, wholeGroup };
    });
}
export type RewardAccessAdministration = Awaited<ReturnType<typeof rewardAccessAdministration>>;
/** Count only active current Rewards administrators for companies the caller administers. */
export function rewardAccessSingleAdminCompanies(ctx:SessionContext,companyIds:string[]){
 const ids=z.array(uuid).max(500).parse(companyIds);
 return withRewardsTenant(ctx,async tx=>{
  if(!ids.length)return [];
  const rows=await tx.select({name:company.legalName}).from(company).where(and(inArray(company.id,ids),sql`app.reward_admin(${company.id})`,sql`app.reward_access_admin_count(${company.id})<2`));
  return rows.map(row=>row.name);
 });
}

export type RewardDeletionReason = 'locked' | 'recommendations' | 'decisions' | 'children' | 'payroll' | 'external' | 'deleted';
export async function rewardDeletionEligibility(ctx: SessionContext, unitId: string) {
    return withRewardsTenant(ctx, async (tx) => {
        await adminUnit(tx, unitId);
        const [r] = await tx.execute<{
            reason: RewardDeletionReason | null;
        }>(sql `select app.reward_deletion_reason(${unitId}::uuid) as reason`);
        return r.reason;
    });
}
/** Board 44c00a5d: every delete carries a reason (the form asks for one). The company's HR administrator deletes through
 * the native maintenance function and the reason is written to the Rewards change log in the same transaction; the
 * whole-group full set-up authority (Group Rewards, CTRO, HR Admin for the whole group) without that HR scope deletes
 * through app.reward_full_config_unit_delete (migration 8080), which applies the same deletion checks and logs. */
export async function deleteRewardReview(ctx: SessionContext, unitId: string, revision: number, confirmation: string, reason?: string) {
    uuid.parse(unitId);
    z.number().int().positive().parse(revision);
    if (confirmation !== unitId)
        throw new RewardMaintenanceError('confirmation');
    const why = reason?.trim() ?? '';
    if (reason !== undefined && (why.length < 10 || why.length > 2000))
        throw new RewardMaintenanceError('reason');
    return withRewardsTenant(ctx, async (tx) => {
        const [route]=await tx.execute<{fullConfig:boolean;companyId:string|null;label:string|null}>(sql`select coalesce(app.reward_full_config_admin(),false) and not exists(select 1 from reward_unit u where u.id=${unitId}::uuid and u.tenant_id=app.current_tenant_id() and app.reward_admin(u.company_id)) as "fullConfig",
          (select u.company_id from reward_unit u where u.id=${unitId}::uuid and u.tenant_id=app.current_tenant_id()) as "companyId",
          (select c.legal_name||' · '||y.name from reward_unit u join company c on c.id=u.company_id and c.tenant_id=u.tenant_id join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id where u.id=${unitId}::uuid and u.tenant_id=app.current_tenant_id()) as label`);
        if(route?.fullConfig){
            if(!why)throw new RewardMaintenanceError('reason');
            const [full]=await tx.execute<{value:{error?:RewardMaintenanceCode;alreadyDeleted?:boolean;cycleId?:string;revision?:number}}>(sql`select app.reward_full_config_unit_delete(${unitId}::uuid,${revision},${why}) as value`);
            if(full.value.error)throw new RewardMaintenanceError(full.value.error);
            if(full.value.alreadyDeleted)return {alreadyDeleted:true};
            await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'reward-unit', aggregateId: unitId, eventType: 'reward-unit.deleted', actor: actorOf(ctx), payload: { cycleId: full.value.cycleId, revision: full.value.revision, retainedSnapshots: true, reason: why } });
            return { alreadyDeleted: false };
        }
        const [row]=await tx.execute<{value:{error?:RewardMaintenanceCode;alreadyDeleted?:boolean;cycleId?:string;revision?:number}}>(sql`select app.reward_maintenance_delete(${unitId}::uuid,${revision}) as value`);
        if(why&&!row.value.error&&!row.value.alreadyDeleted&&route?.companyId)
            await tx.execute(sql`select app.reward_config_change_record('plan','review-deleted',${unitId}::uuid,${(route.label??'Rewards review').slice(0,300)},array[${route.companyId}::uuid],${String((row.value.revision??revision+1))},${why},false,1,
              jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('key','state','label','State','before','draft','after','deleted'))),${unitId}::uuid,null,null)`);
        if(row.value.error)throw new RewardMaintenanceError(row.value.error);
        if(row.value.alreadyDeleted)return {alreadyDeleted:true};
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'reward-unit', aggregateId: unitId, eventType: 'reward-unit.deleted', actor: actorOf(ctx), payload: { cycleId: row.value.cycleId, revision: row.value.revision, retainedSnapshots: true } });
        return { alreadyDeleted: false };
    });
}
