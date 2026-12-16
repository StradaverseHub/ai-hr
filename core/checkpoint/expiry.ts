/** AI-native rebuild, slice S3 — the retention runner's expiry of change review records (migration 9510).
 *
 * Out-of-band only: called by scripts/ai-retention-runner.ts in the physical table owner's own transaction. No user,
 * model or HTTP entry point. db/client-free (the operator runner's import boundary).
 *
 * The owner's session sees only records whose time has passed (9510's owner-session policies). A pass closes up to
 * CHANGE_REVIEW_RETENTION_BATCH prepared records as expired, oldest first, taking them with SKIP LOCKED so it never
 * waits on a record being confirmed, deletes their sealed input and marks their open approver rows stale, in one
 * statement. Records themselves are audit and are never deleted here. Expiry is database-owned. */
import {sql,type SQL} from 'drizzle-orm';
import type {Tx} from '../../db/client';

/** At most this many records per pass, oldest first; the runner reports any backlog. */
export const CHANGE_REVIEW_RETENTION_BATCH=500;
/** Every relation one pass reads or mutates. */
export const CHANGE_REVIEW_MAINTAINED_RELATIONS=Object.freeze(['app.ai_change_review','app.ai_change_review_pending','app.ai_change_review_approver'] as const);

const unavailable=():never=>{throw new Error('Change review retention could not be confirmed.');};
const count=(value:unknown):number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=CHANGE_REVIEW_RETENTION_BATCH?value:unavailable();

/** Expired, still-prepared records by tenant and deadline only, for the runner's backlog signal. */
export function expiredChangeReviewQueueSql():SQL{
 return sql`select tenant_id,expires_at from app.ai_change_review where state='prepared' and expires_at<=now()`;
}

/** Closes up to CHANGE_REVIEW_RETENTION_BATCH expired prepared records and returns how many. Refuses unless this is the
 * physical owner's own read-write session, never the application role. */
export async function retireExpiredChangeReviewsTx(tx:Tx):Promise<number>{
 try{
  const [role]=await tx.execute<{allowed:boolean}>(sql`select current_user=session_user and current_user<>'ai_hr_app'
   and current_setting('transaction_read_only')='off'
   and (select count(*)=${CHANGE_REVIEW_MAINTAINED_RELATIONS.length} and bool_and(r.rolsuper or c.relowner=r.oid)
    from pg_catalog.pg_roles r cross join pg_catalog.pg_class c where r.rolname=current_user
    and c.oid in (${sql.join(CHANGE_REVIEW_MAINTAINED_RELATIONS.map(name=>sql`${name}::regclass`),sql`,`)})) as allowed`);
  if(role?.allowed!==true)return unavailable();
  const [closed]=await tx.execute<{expired:number}>(sql`with due as (
    select tenant_id,id from app.ai_change_review where state='prepared' and expires_at<=now()
    order by expires_at,tenant_id,id limit ${CHANGE_REVIEW_RETENTION_BATCH} for update skip locked
   ), expired as (update app.ai_change_review target set state='expired',closed_at=clock_timestamp() from due
    where target.tenant_id=due.tenant_id and target.id=due.id and target.state='prepared' and target.expires_at<=now()
    returning target.tenant_id,target.id
   ), sealed as (delete from app.ai_change_review_pending p using expired
    where p.tenant_id=expired.tenant_id and p.review_id=expired.id
   ), approvers as (update app.ai_change_review_approver v set state='stale' from expired
    where v.tenant_id=expired.tenant_id and v.review_id=expired.id and v.state='open'
   ) select count(*)::int as expired from expired`);
  return count(closed?.expired);
 }catch{return unavailable();}
}
